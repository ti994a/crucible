"""Unit tests for the evaluation execution handler.

Tests the evaluator module including judgment response parsing,
progress tracking integration, and the overall evaluation pipeline.
"""

import asyncio
import json
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
import structlog

from src.evaluator import (
    _parse_judgment_response,
    _evaluate_single_scenario,
    _run_evaluation_async,
    run_evaluation,
)
from src.progress import ModelProgress, ProgressTracker
from src.schemas import Scenario


# --- Fixtures ---


def _make_scenario(
    scenario_id: str = "scn-test-001",
    scenario_detail: str = "Test scenario detail. Policies Referenced: policy_PE-11.2",
    is_compliant: bool = True,
    non_compliant_reason: str = "",
) -> Scenario:
    """Create a test Scenario object."""
    return Scenario.model_validate({
        "scenario-id": scenario_id,
        "scenario-detail": scenario_detail,
        "is-compliant": is_compliant,
        "non-compliant-reason": non_compliant_reason,
    })


def _make_logger() -> structlog.stdlib.BoundLogger:
    """Create a mock logger."""
    return structlog.get_logger().bind(jobId="test-job")


def _make_tracker(num_models: int = 1, total_scenarios: int = 2) -> MagicMock:
    """Create a mock ProgressTracker."""
    tracker = MagicMock()
    tracker.models = [
        ModelProgress(model_id=f"model-{i}", total=total_scenarios)
        for i in range(num_models)
    ]
    tracker.total_scenarios = total_scenarios * num_models
    tracker.completed_scenarios = 0
    tracker.failed_scenarios = 0
    return tracker


# --- Tests for _parse_judgment_response ---


class TestParseJudgmentResponse:
    """Tests for parsing LLM judgment responses."""

    def test_parse_valid_json_compliant(self):
        """Valid JSON indicating compliant."""
        response = json.dumps({
            "judged-compliant": True,
            "judged-compliant-reason": "",
        })
        compliant, reason = _parse_judgment_response(response)
        assert compliant is True
        assert reason == ""

    def test_parse_valid_json_non_compliant(self):
        """Valid JSON indicating non-compliant with reason."""
        response = json.dumps({
            "judged-compliant": False,
            "judged-compliant-reason": "Violates policy PE-11.2",
        })
        compliant, reason = _parse_judgment_response(response)
        assert compliant is False
        assert reason == "Violates policy PE-11.2"

    def test_parse_json_wrapped_in_markdown_code_block(self):
        """JSON wrapped in ```json ... ``` block."""
        response = '```json\n{"judged-compliant": true, "judged-compliant-reason": ""}\n```'
        compliant, reason = _parse_judgment_response(response)
        assert compliant is True
        assert reason == ""

    def test_parse_json_embedded_in_text(self):
        """JSON object found within surrounding text."""
        response = 'Here is my analysis: {"judged-compliant": false, "judged-compliant-reason": "Non-compliant due to missing controls"} End.'
        compliant, reason = _parse_judgment_response(response)
        assert compliant is False
        assert reason == "Non-compliant due to missing controls"

    def test_parse_invalid_response_raises(self):
        """Non-JSON response raises ValueError."""
        with pytest.raises(ValueError, match="Unable to parse judgment response"):
            _parse_judgment_response("This is not JSON at all")

    def test_parse_empty_string_raises(self):
        """Empty string raises ValueError."""
        with pytest.raises(ValueError, match="Unable to parse judgment response"):
            _parse_judgment_response("")


# --- Tests for _evaluate_single_scenario ---


class TestEvaluateSingleScenario:
    """Tests for single scenario evaluation with mocked Bedrock."""

    @pytest.mark.asyncio
    async def test_successful_evaluation(self):
        """Successful Bedrock call produces a success JudgedScenario."""
        scenario = _make_scenario()
        tracker = _make_tracker()
        logger = _make_logger()

        mock_response = {
            "text": json.dumps({
                "judged-compliant": True,
                "judged-compliant-reason": "",
            }),
            "usage": {
                "inputTokens": 100,
                "outputTokens": 50,
            },
        }

        with patch(
            "src.evaluator.retry_with_backoff",
            new_callable=AsyncMock,
            return_value=mock_response,
        ):
            result = await _evaluate_single_scenario(
                scenario=scenario,
                model_id="anthropic.claude-3-sonnet",
                judgment_prompt="Judge this scenario.",
                temperature=0.0,
                max_tokens=4096,
                top_p=None,
                model_specific_params={},
                tracker=tracker,
                model_index=0,
                logger=logger,
            )

        assert result.judged_status == "success"
        assert result.judged_compliant is True
        assert result.judged_compliant_reason == ""
        assert result.llm_judge_input_tokens == 100
        assert result.llm_judge_output_tokens == 50
        assert result.llm_judge_total_tokens == 150
        assert result.llm_judge == "anthropic.claude-3-sonnet"
        assert result.llm_judge_temp == 0.0
        assert result.llm_judge_params == {}
        assert result.llm_judge_latency_ms >= 0
        # Original scenario fields preserved
        assert result.scenario_id == scenario.scenario_id
        assert result.scenario_detail == scenario.scenario_detail
        assert result.is_compliant == scenario.is_compliant
        assert result.non_compliant_reason == scenario.non_compliant_reason
        # Progress updated
        tracker.increment_completed.assert_called_once()
        assert tracker.models[0].completed == 1

    @pytest.mark.asyncio
    async def test_failed_evaluation_retryable(self):
        """RetryableError produces a failed JudgedScenario."""
        from src.retry import RetryableError

        scenario = _make_scenario(
            is_compliant=False,
            non_compliant_reason="Violates policy",
        )
        tracker = _make_tracker()
        logger = _make_logger()

        with patch(
            "src.evaluator.retry_with_backoff",
            new_callable=AsyncMock,
            side_effect=RetryableError("All retries exhausted"),
        ):
            result = await _evaluate_single_scenario(
                scenario=scenario,
                model_id="anthropic.claude-3-sonnet",
                judgment_prompt="Judge this scenario.",
                temperature=0.7,
                max_tokens=None,
                top_p=None,
                model_specific_params={"deepReasoning": True},
                tracker=tracker,
                model_index=0,
                logger=logger,
            )

        assert result.judged_status == "failed"
        assert result.judged_compliant is None
        assert result.judged_compliant_reason is None
        assert result.llm_judge_input_tokens == 0
        assert result.llm_judge_output_tokens == 0
        assert result.llm_judge_total_tokens == 0
        assert result.llm_judge == "anthropic.claude-3-sonnet"
        assert result.llm_judge_temp == 0.7
        assert result.llm_judge_params == {"deepReasoning": True}
        # Original fields preserved
        assert result.scenario_id == scenario.scenario_id
        assert result.is_compliant is False
        assert result.non_compliant_reason == "Violates policy"
        # Progress updated
        tracker.increment_failed.assert_called_once()
        assert tracker.models[0].failed == 1

    @pytest.mark.asyncio
    async def test_failed_evaluation_non_retryable(self):
        """NonRetryableError produces a failed JudgedScenario."""
        from src.retry import NonRetryableError

        scenario = _make_scenario()
        tracker = _make_tracker()
        logger = _make_logger()

        with patch(
            "src.evaluator.retry_with_backoff",
            new_callable=AsyncMock,
            side_effect=NonRetryableError("Validation error"),
        ):
            result = await _evaluate_single_scenario(
                scenario=scenario,
                model_id="amazon.nova-pro-v1:0",
                judgment_prompt="Judge this.",
                temperature=0.3,
                max_tokens=2048,
                top_p=0.9,
                model_specific_params={},
                tracker=tracker,
                model_index=0,
                logger=logger,
            )

        assert result.judged_status == "failed"
        assert result.judged_compliant is None
        assert result.judged_compliant_reason is None

    @pytest.mark.asyncio
    async def test_records_model_specific_params(self):
        """Model-specific params are recorded in the judgment output."""
        scenario = _make_scenario()
        tracker = _make_tracker()
        logger = _make_logger()

        model_params = {"deepReasoning": True, "budget": 1024}

        mock_response = {
            "text": json.dumps({
                "judged-compliant": False,
                "judged-compliant-reason": "Non-compliant",
            }),
            "usage": {"inputTokens": 200, "outputTokens": 100},
        }

        with patch(
            "src.evaluator.retry_with_backoff",
            new_callable=AsyncMock,
            return_value=mock_response,
        ):
            result = await _evaluate_single_scenario(
                scenario=scenario,
                model_id="amazon.nova-pro-v1:0",
                judgment_prompt="Judge this.",
                temperature=0.5,
                max_tokens=None,
                top_p=None,
                model_specific_params=model_params,
                tracker=tracker,
                model_index=0,
                logger=logger,
            )

        assert result.llm_judge_params == model_params
        assert result.llm_judge_temp == 0.5


# --- Tests for run_evaluation integration ---


class TestRunEvaluation:
    """Integration tests for the full evaluation pipeline with mocks."""

    @pytest.mark.asyncio
    async def test_full_pipeline_two_models(self):
        """Full evaluation with 2 models processes all scenarios correctly."""
        project_data = {
            "name": "Test Project",
            "slug": "test-project",
            "description": "Test",
            "createdAt": "2024-01-01T00:00:00Z",
            "generationPrompt": "Generate scenarios",
            "judgmentPrompt": "Judge this scenario for compliance.",
            "modelConfig": {
                "generationLlm": {
                    "modelId": "gen-model",
                    "params": {"temperature": 0.7},
                },
                "judgmentLlms": [
                    {
                        "modelId": "anthropic.claude-3-sonnet",
                        "inferenceParams": {"temperature": 0.0},
                        "modelSpecificParams": {},
                    },
                    {
                        "modelId": "amazon.nova-pro-v1:0",
                        "inferenceParams": {"temperature": 0.3, "max_tokens": 2048},
                        "modelSpecificParams": {"deepReasoning": True},
                    },
                ],
            },
            "batchConfigs": {},
        }

        batch_data = {
            "scenarios": [
                {
                    "scenario-id": "scn-001",
                    "scenario-detail": "Test scenario 1. Policies Referenced: policy_A",
                    "is-compliant": True,
                    "non-compliant-reason": "",
                },
                {
                    "scenario-id": "scn-002",
                    "scenario-detail": "Test scenario 2. Policies Referenced: policy_B",
                    "is-compliant": False,
                    "non-compliant-reason": "Violates policy B",
                },
            ]
        }

        logger = _make_logger()

        mock_s3 = MagicMock()
        mock_s3.read_project_config.return_value = project_data
        mock_s3.read_json.return_value = batch_data

        mock_bedrock_response = {
            "text": json.dumps({
                "judged-compliant": True,
                "judged-compliant-reason": "",
            }),
            "usage": {"inputTokens": 100, "outputTokens": 50},
        }

        with patch("src.evaluator.S3Client", return_value=mock_s3), \
             patch("src.evaluator.retry_with_backoff", new_callable=AsyncMock, return_value=mock_bedrock_response), \
             patch("src.evaluator.track_progress") as mock_track:

            # Setup the async context manager mock
            mock_tracker = MagicMock()
            mock_tracker.models = None

            async def track_cm(*args, **kwargs):
                class _CM:
                    async def __aenter__(self_inner):
                        return mock_tracker
                    async def __aexit__(self_inner, *exc):
                        pass
                return _CM()

            # Use a real async context manager
            from contextlib import asynccontextmanager

            @asynccontextmanager
            async def fake_track_progress(*args, **kwargs):
                mock_tracker.models = None
                yield mock_tracker

            mock_track.side_effect = fake_track_progress

            await _run_evaluation_async(
                project_slug="test-project",
                job_id="eval-001",
                batch_id="batch-001",
                s3_bucket="test-bucket",
                logger=logger,
            )

        # Verify S3 write was called for both models
        assert mock_s3.write_json.call_count == 2

    def test_run_evaluation_calls_async(self):
        """run_evaluation() wraps the async implementation."""
        with patch("src.evaluator._run_evaluation_async", new_callable=AsyncMock) as mock_async:
            mock_async.return_value = None
            run_evaluation("slug", "job-1", "batch-1", "bucket", _make_logger())
            mock_async.assert_called_once_with("slug", "job-1", "batch-1", "bucket", pytest.approx(mock_async.call_args[0][4], abs=1))

    def test_invalid_batch_raises_error(self):
        """Invalid scenario batch data raises descriptive error."""
        project_data = {
            "name": "Test",
            "slug": "test",
            "description": "Test",
            "createdAt": "2024-01-01T00:00:00Z",
            "generationPrompt": "Gen",
            "judgmentPrompt": "Judge",
            "modelConfig": {
                "generationLlm": {"modelId": "gen", "params": {}},
                "judgmentLlms": [{"modelId": "judge", "inferenceParams": {}, "modelSpecificParams": {}}],
            },
        }

        # Invalid batch - missing required fields
        bad_batch = {"scenarios": [{"bad": "data"}]}

        mock_s3 = MagicMock()
        mock_s3.read_project_config.return_value = project_data
        mock_s3.read_json.return_value = bad_batch

        logger = _make_logger()

        with patch("src.evaluator.S3Client", return_value=mock_s3), \
             patch("src.evaluator.track_progress") as mock_track:

            from contextlib import asynccontextmanager

            @asynccontextmanager
            async def fake_track_progress(*args, **kwargs):
                yield MagicMock()

            mock_track.side_effect = fake_track_progress

            with pytest.raises(ValueError, match="Scenario batch does not conform"):
                run_evaluation("test", "job-1", "batch-1", "bucket", logger)


# --- Tests for per-model progress tracking ---


class TestProgressTracking:
    """Tests for per-model progress tracking during evaluation."""

    @pytest.mark.asyncio
    async def test_model_progress_initialized(self):
        """Tracker models are initialized with correct totals."""
        project_data = {
            "name": "Test",
            "slug": "test",
            "description": "Test",
            "createdAt": "2024-01-01T00:00:00Z",
            "generationPrompt": "Gen",
            "judgmentPrompt": "Judge",
            "modelConfig": {
                "generationLlm": {"modelId": "gen", "params": {}},
                "judgmentLlms": [
                    {"modelId": "model-a", "inferenceParams": {"temperature": 0.0}, "modelSpecificParams": {}},
                    {"modelId": "model-b", "inferenceParams": {"temperature": 0.5}, "modelSpecificParams": {}},
                ],
            },
        }

        batch_data = {
            "scenarios": [
                {"scenario-id": "s1", "scenario-detail": "Detail. Policies Referenced: p1", "is-compliant": True, "non-compliant-reason": ""},
                {"scenario-id": "s2", "scenario-detail": "Detail. Policies Referenced: p2", "is-compliant": False, "non-compliant-reason": "Reason"},
                {"scenario-id": "s3", "scenario-detail": "Detail. Policies Referenced: p3", "is-compliant": True, "non-compliant-reason": ""},
            ]
        }

        logger = _make_logger()
        mock_s3 = MagicMock()
        mock_s3.read_project_config.return_value = project_data
        mock_s3.read_json.return_value = batch_data

        mock_response = {
            "text": json.dumps({"judged-compliant": True, "judged-compliant-reason": ""}),
            "usage": {"inputTokens": 50, "outputTokens": 25},
        }

        captured_tracker = {}

        from contextlib import asynccontextmanager

        @asynccontextmanager
        async def fake_track_progress(*args, **kwargs):
            tracker = MagicMock()
            tracker.models = None
            tracker.total_scenarios = 0
            captured_tracker["tracker"] = tracker
            yield tracker

        with patch("src.evaluator.S3Client", return_value=mock_s3), \
             patch("src.evaluator.retry_with_backoff", new_callable=AsyncMock, return_value=mock_response), \
             patch("src.evaluator.track_progress", side_effect=fake_track_progress):

            await _run_evaluation_async("test", "job-1", "batch-1", "bucket", logger)

        tracker = captured_tracker["tracker"]
        # Total scenarios = 3 scenarios × 2 models = 6
        assert tracker.total_scenarios == 6
        # Models list should have been set
        assert tracker.models is not None
        assert len(tracker.models) == 2
        assert tracker.models[0].model_id == "model-a"
        assert tracker.models[0].total == 3
        assert tracker.models[1].model_id == "model-b"
        assert tracker.models[1].total == 3
