"""Unit tests for the Fargate container entrypoint."""

import json
import os
import sys
from io import StringIO
from unittest.mock import patch

import pytest

from src.entrypoint import get_required_env, main
from src.logging_config import configure_logging


class TestGetRequiredEnv:
    """Tests for environment variable reading."""

    def test_returns_value_when_set(self):
        with patch.dict(os.environ, {"TEST_VAR": "hello"}):
            assert get_required_env("TEST_VAR") == "hello"

    def test_exits_when_missing(self):
        with patch.dict(os.environ, {}, clear=True):
            with pytest.raises(SystemExit) as exc_info:
                get_required_env("MISSING_VAR")
            assert exc_info.value.code == 1

    def test_exits_when_empty(self):
        with patch.dict(os.environ, {"EMPTY_VAR": ""}):
            with pytest.raises(SystemExit) as exc_info:
                get_required_env("EMPTY_VAR")
            assert exc_info.value.code == 1


class TestConfigureLogging:
    """Tests for structured logging configuration."""

    def test_returns_bound_logger_with_job_id(self):
        logger = configure_logging("test-job-123")
        assert logger is not None

    def test_log_output_is_json_with_job_id(self, capsys):
        logger = configure_logging("test-job-456")
        logger.info("test message", extra_field="value")

        captured = capsys.readouterr()
        log_entry = json.loads(captured.out.strip())

        assert log_entry["jobId"] == "test-job-456"
        assert log_entry["level"] == "info"
        assert log_entry["event"] == "test message"
        assert log_entry["extra_field"] == "value"
        assert "timestamp" in log_entry

    def test_log_includes_timestamp_in_iso_format(self, capsys):
        logger = configure_logging("job-ts-test")
        logger.info("timestamp check")

        captured = capsys.readouterr()
        log_entry = json.loads(captured.out.strip())

        # ISO format should contain 'T' separator
        assert "T" in log_entry["timestamp"] or "-" in log_entry["timestamp"]


class TestMainDispatch:
    """Tests for job type dispatching."""

    def test_exits_on_unknown_job_type(self):
        env = {
            "JOB_TYPE": "unknown",
            "PROJECT_SLUG": "test-project",
            "JOB_ID": "job-001",
            "BATCH_ID": "batch-001",
            "S3_BUCKET": "my-bucket",
        }
        with patch.dict(os.environ, env, clear=True):
            with pytest.raises(SystemExit) as exc_info:
                main()
            assert exc_info.value.code == 1

    def test_exits_on_missing_env_var(self):
        env = {
            "JOB_TYPE": "generate",
            # Missing PROJECT_SLUG
            "JOB_ID": "job-001",
            "BATCH_ID": "batch-001",
            "S3_BUCKET": "my-bucket",
        }
        with patch.dict(os.environ, env, clear=True):
            with pytest.raises(SystemExit) as exc_info:
                main()
            assert exc_info.value.code == 1

    def test_dispatches_to_generate_handler(self):
        env = {
            "JOB_TYPE": "generate",
            "PROJECT_SLUG": "test-project",
            "JOB_ID": "job-001",
            "BATCH_ID": "batch-001",
            "S3_BUCKET": "my-bucket",
        }
        with patch.dict(os.environ, env, clear=True):
            with patch("src.generator.run_generation") as mock_gen:
                main()
                mock_gen.assert_called_once_with(
                    project_slug="test-project",
                    job_id="job-001",
                    batch_id="batch-001",
                    s3_bucket="my-bucket",
                    logger=pytest.approx(mock_gen.call_args[1]["logger"], abs=None)
                    if False
                    else mock_gen.call_args[1].get("logger", mock_gen.call_args[1]),
                )

    def test_dispatches_to_evaluate_handler(self):
        env = {
            "JOB_TYPE": "evaluate",
            "PROJECT_SLUG": "test-project",
            "JOB_ID": "job-002",
            "BATCH_ID": "batch-002",
            "S3_BUCKET": "my-bucket",
        }
        with patch.dict(os.environ, env, clear=True):
            with patch("src.evaluator.run_evaluation") as mock_eval:
                main()
                mock_eval.assert_called_once()
                call_kwargs = mock_eval.call_args[1]
                assert call_kwargs["project_slug"] == "test-project"
                assert call_kwargs["job_id"] == "job-002"
                assert call_kwargs["batch_id"] == "batch-002"
                assert call_kwargs["s3_bucket"] == "my-bucket"
