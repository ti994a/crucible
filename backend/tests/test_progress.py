"""Unit tests for the progress tracking module."""

import asyncio
import json
import time
from datetime import datetime, timezone
from unittest.mock import MagicMock, patch

import pytest

from src.progress import (
    ModelProgress,
    ProgressTracker,
    _write_status_to_s3,
    track_progress,
)


class TestModelProgress:
    """Tests for ModelProgress dataclass."""

    def test_to_dict(self):
        mp = ModelProgress(model_id="claude-3", completed=5, failed=1, total=10)
        result = mp.to_dict()
        assert result == {
            "modelId": "claude-3",
            "completed": 5,
            "failed": 1,
            "total": 10,
        }

    def test_defaults(self):
        mp = ModelProgress(model_id="nova-pro")
        assert mp.completed == 0
        assert mp.failed == 0
        assert mp.total == 0


class TestProgressTracker:
    """Tests for ProgressTracker state management."""

    def test_initial_state(self):
        tracker = ProgressTracker(
            job_id="job-001",
            job_type="generate",
            project_slug="my-project",
            s3_bucket="my-bucket",
        )
        assert tracker.status == "running"
        assert tracker.completed_scenarios == 0
        assert tracker.failed_scenarios == 0
        assert tracker.total_scenarios == 0
        assert tracker.models is None
        assert tracker.error is None

    def test_s3_key_format(self):
        tracker = ProgressTracker(
            job_id="job-123",
            job_type="evaluate",
            project_slug="nist-eval",
            s3_bucket="bucket",
        )
        assert tracker._s3_key == "projects/nist-eval/jobs/job-123/status.json"

    def test_elapsed_seconds_increases(self):
        tracker = ProgressTracker(
            job_id="job-001",
            job_type="generate",
            project_slug="proj",
            s3_bucket="bucket",
        )
        t1 = tracker.elapsed_seconds
        time.sleep(0.05)
        t2 = tracker.elapsed_seconds
        assert t2 > t1

    def test_mark_completed(self):
        tracker = ProgressTracker(
            job_id="job-001",
            job_type="generate",
            project_slug="proj",
            s3_bucket="bucket",
        )
        tracker.mark_completed()
        assert tracker.status == "completed"

    def test_mark_failed(self):
        tracker = ProgressTracker(
            job_id="job-001",
            job_type="generate",
            project_slug="proj",
            s3_bucket="bucket",
        )
        tracker.mark_failed("Something went wrong")
        assert tracker.status == "failed"
        assert tracker.error == "Something went wrong"

    def test_increment_completed(self):
        tracker = ProgressTracker(
            job_id="job-001",
            job_type="generate",
            project_slug="proj",
            s3_bucket="bucket",
        )
        tracker.increment_completed()
        tracker.increment_completed(3)
        assert tracker.completed_scenarios == 4

    def test_increment_failed(self):
        tracker = ProgressTracker(
            job_id="job-001",
            job_type="generate",
            project_slug="proj",
            s3_bucket="bucket",
        )
        tracker.increment_failed()
        tracker.increment_failed(2)
        assert tracker.failed_scenarios == 3

    def test_to_dict_basic(self):
        tracker = ProgressTracker(
            job_id="job-001",
            job_type="generate",
            project_slug="proj",
            s3_bucket="bucket",
        )
        tracker.total_scenarios = 50
        tracker.completed_scenarios = 10
        tracker.failed_scenarios = 2

        d = tracker.to_dict()
        assert d["jobId"] == "job-001"
        assert d["jobType"] == "generate"
        assert d["projectSlug"] == "proj"
        assert d["status"] == "running"
        assert d["totalScenarios"] == 50
        assert d["completedScenarios"] == 10
        assert d["failedScenarios"] == 2
        assert "elapsedSeconds" in d
        assert "startedAt" in d
        assert "models" not in d
        assert "error" not in d

    def test_to_dict_with_models(self):
        tracker = ProgressTracker(
            job_id="job-002",
            job_type="evaluate",
            project_slug="proj",
            s3_bucket="bucket",
        )
        tracker.models = [
            ModelProgress(model_id="claude-3", completed=5, failed=0, total=10),
            ModelProgress(model_id="nova-pro", completed=3, failed=1, total=10),
        ]

        d = tracker.to_dict()
        assert "models" in d
        assert len(d["models"]) == 2
        assert d["models"][0]["modelId"] == "claude-3"
        assert d["models"][1]["failed"] == 1

    def test_to_dict_with_error(self):
        tracker = ProgressTracker(
            job_id="job-003",
            job_type="generate",
            project_slug="proj",
            s3_bucket="bucket",
        )
        tracker.mark_failed("Boom")

        d = tracker.to_dict()
        assert d["status"] == "failed"
        assert d["error"] == "Boom"

    def test_started_at_is_iso_format(self):
        tracker = ProgressTracker(
            job_id="job-001",
            job_type="generate",
            project_slug="proj",
            s3_bucket="bucket",
        )
        # Should be parseable as ISO datetime
        dt = datetime.fromisoformat(tracker.started_at)
        assert dt.tzinfo is not None


class TestWriteStatusToS3:
    """Tests for S3 write function."""

    @patch("src.progress.boto3.client")
    def test_writes_json_to_correct_key(self, mock_boto_client):
        mock_s3 = MagicMock()
        mock_boto_client.return_value = mock_s3

        tracker = ProgressTracker(
            job_id="job-001",
            job_type="generate",
            project_slug="proj",
            s3_bucket="my-bucket",
        )
        tracker.total_scenarios = 10
        logger = MagicMock()

        _write_status_to_s3(tracker, logger)

        mock_boto_client.assert_called_once_with("s3")
        mock_s3.put_object.assert_called_once()
        call_kwargs = mock_s3.put_object.call_args[1]
        assert call_kwargs["Bucket"] == "my-bucket"
        assert call_kwargs["Key"] == "projects/proj/jobs/job-001/status.json"
        assert call_kwargs["ContentType"] == "application/json"

        # Verify body is valid JSON
        body = json.loads(call_kwargs["Body"].decode("utf-8"))
        assert body["jobId"] == "job-001"
        assert body["totalScenarios"] == 10

    @patch("src.progress.boto3.client")
    def test_logs_warning_on_s3_failure(self, mock_boto_client):
        mock_s3 = MagicMock()
        mock_s3.put_object.side_effect = Exception("S3 unreachable")
        mock_boto_client.return_value = mock_s3

        tracker = ProgressTracker(
            job_id="job-001",
            job_type="generate",
            project_slug="proj",
            s3_bucket="my-bucket",
        )
        logger = MagicMock()

        # Should not raise
        _write_status_to_s3(tracker, logger)
        logger.warning.assert_called_once()


class TestTrackProgressContextManager:
    """Tests for the async context manager."""

    @patch("src.progress._write_status_to_s3")
    def test_normal_completion_writes_completed_status(self, mock_write):
        logger = MagicMock()

        async def _run():
            async with track_progress(
                job_id="job-001",
                job_type="generate",
                project_slug="proj",
                s3_bucket="bucket",
                logger=logger,
                interval=0.05,
            ) as tracker:
                tracker.total_scenarios = 5
                tracker.increment_completed(5)

        asyncio.run(_run())

        # Final write should have status "completed"
        last_call = mock_write.call_args_list[-1]
        final_tracker = last_call[0][0]
        assert final_tracker.status == "completed"
        assert final_tracker.completed_scenarios == 5

    @patch("src.progress._write_status_to_s3")
    def test_exception_writes_failed_status(self, mock_write):
        logger = MagicMock()

        async def _run():
            async with track_progress(
                job_id="job-002",
                job_type="evaluate",
                project_slug="proj",
                s3_bucket="bucket",
                logger=logger,
                interval=0.05,
            ) as tracker:
                tracker.total_scenarios = 10
                raise ValueError("Something bad")

        with pytest.raises(ValueError, match="Something bad"):
            asyncio.run(_run())

        # Final write should have status "failed"
        last_call = mock_write.call_args_list[-1]
        final_tracker = last_call[0][0]
        assert final_tracker.status == "failed"
        assert "ValueError: Something bad" in final_tracker.error

    @patch("src.progress._write_status_to_s3")
    def test_periodic_writes_happen(self, mock_write):
        logger = MagicMock()

        async def _run():
            async with track_progress(
                job_id="job-003",
                job_type="generate",
                project_slug="proj",
                s3_bucket="bucket",
                logger=logger,
                interval=0.05,
            ) as tracker:
                # Wait for at least 2 periodic writes
                await asyncio.sleep(0.15)

        asyncio.run(_run())

        # Should have multiple writes (periodic + final)
        assert mock_write.call_count >= 3

    @patch("src.progress._write_status_to_s3")
    def test_tracker_yields_running_status(self, mock_write):
        logger = MagicMock()
        captured_status = {}

        async def _run():
            async with track_progress(
                job_id="job-004",
                job_type="generate",
                project_slug="proj",
                s3_bucket="bucket",
                logger=logger,
                interval=0.05,
            ) as tracker:
                captured_status["status"] = tracker.status
                captured_status["job_id"] = tracker.job_id
                captured_status["job_type"] = tracker.job_type
                captured_status["project_slug"] = tracker.project_slug

        asyncio.run(_run())

        assert captured_status["status"] == "running"
        assert captured_status["job_id"] == "job-004"
        assert captured_status["job_type"] == "generate"
        assert captured_status["project_slug"] == "proj"
