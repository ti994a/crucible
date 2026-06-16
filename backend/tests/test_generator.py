"""Unit tests for scenario generation logic."""

import json
from unittest.mock import MagicMock, patch, call

import pytest

from src.generator import (
    _append_policies_referenced,
    _build_policies_text,
    _compute_compliance_distribution,
    _extract_policy_ids,
    _generate_scenario_id,
    _select_policies,
    run_generation,
)
from src.schemas import Scenario, ScenarioBatchFile


class TestSelectPolicies:
    """Tests for policy selection logic."""

    def test_selects_exact_count(self):
        policies = [("a.md", "content a"), ("b.md", "content b"), ("c.md", "content c")]
        selected = _select_policies(policies, 2)
        assert len(selected) == 2

    def test_caps_at_available_count(self):
        policies = [("a.md", "content a"), ("b.md", "content b")]
        selected = _select_policies(policies, 5)
        assert len(selected) == 2

    def test_returns_subset_of_input(self):
        policies = [("a.md", "content a"), ("b.md", "content b"), ("c.md", "content c")]
        selected = _select_policies(policies, 2)
        for item in selected:
            assert item in policies


class TestBuildPoliciesText:
    """Tests for combining policies into prompt text."""

    def test_combines_with_headers(self):
        policies = [("policy_A.md", "Rule A content"), ("policy_B.md", "Rule B content")]
        text = _build_policies_text(policies)
        assert "### policy_A.md" in text
        assert "Rule A content" in text
        assert "### policy_B.md" in text
        assert "Rule B content" in text

    def test_empty_list_returns_empty(self):
        text = _build_policies_text([])
        assert text == ""


class TestExtractPolicyIds:
    """Tests for policy ID extraction from filenames."""

    def test_removes_md_extension(self):
        policies = [("policy_PE-11.md", ""), ("policy_IA-4.md", "")]
        ids = _extract_policy_ids(policies)
        assert ids == ["policy_PE-11", "policy_IA-4"]

    def test_handles_no_extension(self):
        policies = [("policy_no_ext", "")]
        ids = _extract_policy_ids(policies)
        assert ids == ["policy_no_ext"]

    def test_handles_multiple_dots(self):
        policies = [("policy.v2.md", "")]
        ids = _extract_policy_ids(policies)
        assert ids == ["policy.v2"]


class TestAppendPoliciesReferenced:
    """Tests for Policies_Referenced annotation."""

    def test_appends_single_policy(self):
        result = _append_policies_referenced("Some scenario detail.", ["policy_A"])
        assert result == "Some scenario detail. Policies Referenced: policy_A"

    def test_appends_multiple_policies(self):
        result = _append_policies_referenced(
            "Detail text.", ["policy_PE-11", "policy_IA-4"]
        )
        assert result == "Detail text. Policies Referenced: policy_PE-11, policy_IA-4"

    def test_strips_trailing_whitespace(self):
        result = _append_policies_referenced("Detail text.   ", ["policy_A"])
        assert result == "Detail text. Policies Referenced: policy_A"


class TestComputeComplianceDistribution:
    """Tests for compliance ratio distribution."""

    def test_correct_total_count(self):
        dist = _compute_compliance_distribution(10, 0.7)
        assert len(dist) == 10

    def test_correct_compliant_count(self):
        dist = _compute_compliance_distribution(10, 0.7)
        assert dist.count(True) == 7
        assert dist.count(False) == 3

    def test_all_compliant(self):
        dist = _compute_compliance_distribution(5, 1.0)
        assert dist.count(True) == 5
        assert dist.count(False) == 0

    def test_all_non_compliant(self):
        dist = _compute_compliance_distribution(5, 0.0)
        assert dist.count(True) == 0
        assert dist.count(False) == 5

    def test_rounding_behavior(self):
        # 0.3 * 10 = 3.0, so should be exact
        dist = _compute_compliance_distribution(10, 0.3)
        assert dist.count(True) == 3


class TestGenerateScenarioId:
    """Tests for unique scenario ID generation."""

    def test_starts_with_prefix(self):
        sid = _generate_scenario_id()
        assert sid.startswith("scn-")

    def test_unique_ids(self):
        ids = {_generate_scenario_id() for _ in range(100)}
        assert len(ids) == 100

    def test_correct_format(self):
        sid = _generate_scenario_id()
        # scn- + 12 hex chars
        assert len(sid) == 16


class TestRunGeneration:
    """Integration tests for the full generation handler."""

    def _make_project_config(self):
        return {
            "name": "Test Project",
            "slug": "test-project",
            "description": "A test project",
            "createdAt": "2024-01-01T00:00:00Z",
            "generationPrompt": "Generate a compliance scenario based on the policies.",
            "judgmentPrompt": "Judge this scenario.",
            "modelConfig": {
                "generationLlm": {
                    "modelId": "anthropic.claude-3-sonnet-20240229-v1:0",
                    "params": {"temperature": 0.7, "max_tokens": 4096},
                },
                "judgmentLlms": [],
            },
            "batchConfigs": {
                "batch-001": {
                    "policiesPerScenario": 2,
                    "scenarioLength": "medium",
                    "batchSize": 3,
                    "compliantRatio": 0.67,
                    "generationLlm": "anthropic.claude-3-sonnet-20240229-v1:0",
                    "generationPrompt": "Generate a compliance scenario.",
                }
            },
        }

    def _make_bedrock_response(self, is_compliant: bool):
        if is_compliant:
            return {
                "scenario-detail": "A company follows all security protocols correctly.",
                "is-compliant": True,
                "non-compliant-reason": "",
            }
        else:
            return {
                "scenario-detail": "A company lacks proper access controls.",
                "is-compliant": False,
                "non-compliant-reason": "Violates policy_AC-1 section 3.1.",
            }

    @patch("src.generator.BedrockClient")
    @patch("src.generator.S3Client")
    def test_generates_correct_number_of_scenarios(self, MockS3, MockBedrock):
        mock_s3 = MockS3.return_value
        mock_bedrock = MockBedrock.return_value
        logger = MagicMock()

        project_config = self._make_project_config()
        mock_s3.read_project_config.return_value = project_config
        mock_s3.read_policy_files.return_value = [
            ("policy_AC-1.md", "Access control policy content"),
            ("policy_PE-11.md", "Physical security policy content"),
            ("policy_IA-4.md", "Identity policy content"),
        ]

        # Return valid scenarios for each call
        mock_bedrock.generate_scenario.side_effect = lambda **kwargs: (
            self._make_bedrock_response(kwargs["is_compliant"])
        )

        run_generation(
            project_slug="test-project",
            job_id="job-001",
            batch_id="batch-001",
            s3_bucket="test-bucket",
            logger=logger,
        )

        # Verify batch was written
        mock_s3.write_scenario_batch.assert_called_once()
        call_args = mock_s3.write_scenario_batch.call_args
        assert call_args[0][0] == "test-project"
        assert call_args[0][1] == "batch-001"

        batch_data = call_args[0][2]
        assert "scenarios" in batch_data
        assert len(batch_data["scenarios"]) == 3

    @patch("src.generator.BedrockClient")
    @patch("src.generator.S3Client")
    def test_assigns_unique_scenario_ids(self, MockS3, MockBedrock):
        mock_s3 = MockS3.return_value
        mock_bedrock = MockBedrock.return_value
        logger = MagicMock()

        project_config = self._make_project_config()
        mock_s3.read_project_config.return_value = project_config
        mock_s3.read_policy_files.return_value = [
            ("policy_AC-1.md", "Access control"),
            ("policy_PE-11.md", "Physical security"),
        ]

        mock_bedrock.generate_scenario.side_effect = lambda **kwargs: (
            self._make_bedrock_response(kwargs["is_compliant"])
        )

        run_generation(
            project_slug="test-project",
            job_id="job-001",
            batch_id="batch-001",
            s3_bucket="test-bucket",
            logger=logger,
        )

        batch_data = mock_s3.write_scenario_batch.call_args[0][2]
        ids = [s["scenario-id"] for s in batch_data["scenarios"]]
        assert len(ids) == len(set(ids)), "Scenario IDs must be unique"

    @patch("src.generator.BedrockClient")
    @patch("src.generator.S3Client")
    def test_appends_policies_referenced(self, MockS3, MockBedrock):
        mock_s3 = MockS3.return_value
        mock_bedrock = MockBedrock.return_value
        logger = MagicMock()

        project_config = self._make_project_config()
        mock_s3.read_project_config.return_value = project_config
        mock_s3.read_policy_files.return_value = [
            ("policy_AC-1.md", "Access control"),
            ("policy_PE-11.md", "Physical security"),
        ]

        mock_bedrock.generate_scenario.side_effect = lambda **kwargs: (
            self._make_bedrock_response(kwargs["is_compliant"])
        )

        run_generation(
            project_slug="test-project",
            job_id="job-001",
            batch_id="batch-001",
            s3_bucket="test-bucket",
            logger=logger,
        )

        batch_data = mock_s3.write_scenario_batch.call_args[0][2]
        for scenario in batch_data["scenarios"]:
            assert "Policies Referenced:" in scenario["scenario-detail"]

    @patch("src.generator.BedrockClient")
    @patch("src.generator.S3Client")
    def test_skips_invalid_scenarios_and_continues(self, MockS3, MockBedrock):
        mock_s3 = MockS3.return_value
        mock_bedrock = MockBedrock.return_value
        logger = MagicMock()

        project_config = self._make_project_config()
        mock_s3.read_project_config.return_value = project_config
        mock_s3.read_policy_files.return_value = [
            ("policy_AC-1.md", "Access control"),
            ("policy_PE-11.md", "Physical security"),
        ]

        # First call fails, rest succeed
        call_count = [0]

        def side_effect(**kwargs):
            call_count[0] += 1
            if call_count[0] == 1:
                raise ValueError("Model returned garbage")
            return self._make_bedrock_response(kwargs["is_compliant"])

        mock_bedrock.generate_scenario.side_effect = side_effect

        run_generation(
            project_slug="test-project",
            job_id="job-001",
            batch_id="batch-001",
            s3_bucket="test-bucket",
            logger=logger,
        )

        # Should still write a batch with 2 scenarios (1 failed out of 3)
        batch_data = mock_s3.write_scenario_batch.call_args[0][2]
        assert len(batch_data["scenarios"]) == 2

    @patch("src.generator.BedrockClient")
    @patch("src.generator.S3Client")
    def test_updates_project_config_with_batch_config(self, MockS3, MockBedrock):
        mock_s3 = MockS3.return_value
        mock_bedrock = MockBedrock.return_value
        logger = MagicMock()

        project_config = self._make_project_config()
        mock_s3.read_project_config.return_value = project_config
        mock_s3.read_policy_files.return_value = [
            ("policy_AC-1.md", "Access control"),
            ("policy_PE-11.md", "Physical security"),
        ]

        mock_bedrock.generate_scenario.side_effect = lambda **kwargs: (
            self._make_bedrock_response(kwargs["is_compliant"])
        )

        run_generation(
            project_slug="test-project",
            job_id="job-001",
            batch_id="batch-001",
            s3_bucket="test-bucket",
            logger=logger,
        )

        # Verify project config was updated
        mock_s3.write_project_config.assert_called_once()
        call_args = mock_s3.write_project_config.call_args
        assert call_args[0][0] == "test-project"
        updated_config = call_args[0][1]
        assert "batch-001" in updated_config["batchConfigs"]

    @patch("src.generator.BedrockClient")
    @patch("src.generator.S3Client")
    def test_raises_on_empty_generation_prompt(self, MockS3, MockBedrock):
        mock_s3 = MockS3.return_value
        logger = MagicMock()

        project_config = self._make_project_config()
        project_config["generationPrompt"] = ""
        mock_s3.read_project_config.return_value = project_config

        with pytest.raises(ValueError, match="no generation prompt"):
            run_generation(
                project_slug="test-project",
                job_id="job-001",
                batch_id="batch-001",
                s3_bucket="test-bucket",
                logger=logger,
            )

    @patch("src.generator.BedrockClient")
    @patch("src.generator.S3Client")
    def test_raises_on_no_policies(self, MockS3, MockBedrock):
        mock_s3 = MockS3.return_value
        logger = MagicMock()

        project_config = self._make_project_config()
        mock_s3.read_project_config.return_value = project_config
        mock_s3.read_policy_files.return_value = []

        with pytest.raises(ValueError, match="No policy files found"):
            run_generation(
                project_slug="test-project",
                job_id="job-001",
                batch_id="batch-001",
                s3_bucket="test-bucket",
                logger=logger,
            )

    @patch("src.generator.BedrockClient")
    @patch("src.generator.S3Client")
    def test_ground_truth_consistency(self, MockS3, MockBedrock):
        mock_s3 = MockS3.return_value
        mock_bedrock = MockBedrock.return_value
        logger = MagicMock()

        project_config = self._make_project_config()
        mock_s3.read_project_config.return_value = project_config
        mock_s3.read_policy_files.return_value = [
            ("policy_AC-1.md", "Access control"),
            ("policy_PE-11.md", "Physical security"),
        ]

        mock_bedrock.generate_scenario.side_effect = lambda **kwargs: (
            self._make_bedrock_response(kwargs["is_compliant"])
        )

        run_generation(
            project_slug="test-project",
            job_id="job-001",
            batch_id="batch-001",
            s3_bucket="test-bucket",
            logger=logger,
        )

        batch_data = mock_s3.write_scenario_batch.call_args[0][2]
        for scenario in batch_data["scenarios"]:
            if scenario["is-compliant"]:
                assert scenario["non-compliant-reason"] == ""
            else:
                assert scenario["non-compliant-reason"] != ""
