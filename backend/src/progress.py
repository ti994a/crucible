"""Progress tracking for Fargate jobs.

Writes status.json to S3 every 5 seconds to enable the browser-side
Progress Dashboard to poll job progress. Usable by both generator and
evaluator job types.

Status file path: projects/<slug>/jobs/<job-id>/status.json
"""

import asyncio
import json
import time
import traceback
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import AsyncIterator, Optional

import boto3
import structlog


@dataclass
class ModelProgress:
    """Per-model progress tracking for evaluation jobs."""

    model_id: str
    completed: int = 0
    failed: int = 0
    total: int = 0

    def to_dict(self) -> dict:
        return {
            "modelId": self.model_id,
            "completed": self.completed,
            "failed": self.failed,
            "total": self.total,
        }


@dataclass
class ProgressTracker:
    """Mutable progress state shared between the job logic and the writer task.

    Thread-safe for single-writer patterns (job logic updates fields,
    writer task reads them periodically).
    """

    job_id: str
    job_type: str
    project_slug: str
    s3_bucket: str
    started_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat(timespec="seconds"))
    status: str = "running"
    total_scenarios: int = 0
    completed_scenarios: int = 0
    failed_scenarios: int = 0
    models: Optional[list[ModelProgress]] = None
    error: Optional[str] = None

    _s3_key: str = field(init=False, repr=False)
    _start_time: float = field(init=False, repr=False)

    def __post_init__(self) -> None:
        self._s3_key = f"projects/{self.project_slug}/jobs/{self.job_id}/status.json"
        self._start_time = time.monotonic()

    @property
    def elapsed_seconds(self) -> float:
        return round(time.monotonic() - self._start_time, 1)

    def to_dict(self) -> dict:
        data: dict = {
            "jobId": self.job_id,
            "jobType": self.job_type,
            "projectSlug": self.project_slug,
            "startedAt": self.started_at,
            "status": self.status,
            "totalScenarios": self.total_scenarios,
            "completedScenarios": self.completed_scenarios,
            "failedScenarios": self.failed_scenarios,
            "elapsedSeconds": self.elapsed_seconds,
        }
        if self.models is not None:
            data["models"] = [m.to_dict() for m in self.models]
        if self.error is not None:
            data["error"] = self.error
        return data

    def mark_completed(self) -> None:
        """Mark the job as successfully completed."""
        self.status = "completed"

    def mark_failed(self, error_message: str) -> None:
        """Mark the job as failed with an error message."""
        self.status = "failed"
        self.error = error_message

    def increment_completed(self, count: int = 1) -> None:
        """Increment the completed scenario counter."""
        self.completed_scenarios += count

    def increment_failed(self, count: int = 1) -> None:
        """Increment the failed scenario counter."""
        self.failed_scenarios += count


def _write_status_to_s3(tracker: ProgressTracker, logger: structlog.stdlib.BoundLogger) -> None:
    """Write the current status.json to S3 using boto3 PutObject."""
    s3_client = boto3.client("s3")
    body = json.dumps(tracker.to_dict(), separators=(",", ":"))
    try:
        s3_client.put_object(
            Bucket=tracker.s3_bucket,
            Key=tracker._s3_key,
            Body=body.encode("utf-8"),
            ContentType="application/json",
        )
    except Exception:
        logger.warning("Failed to write status.json to S3", key=tracker._s3_key, exc_info=True)


async def _progress_writer_loop(
    tracker: ProgressTracker,
    logger: structlog.stdlib.BoundLogger,
    interval: float = 5.0,
) -> None:
    """Periodically write status.json to S3 until cancelled.

    Runs as an asyncio task. Writes every `interval` seconds.
    Catches and logs S3 write failures without crashing.
    """
    while True:
        _write_status_to_s3(tracker, logger)
        logger.debug("Progress written to S3", key=tracker._s3_key, elapsed=tracker.elapsed_seconds)
        await asyncio.sleep(interval)


@asynccontextmanager
async def track_progress(
    job_id: str,
    job_type: str,
    project_slug: str,
    s3_bucket: str,
    logger: structlog.stdlib.BoundLogger,
    interval: float = 5.0,
) -> AsyncIterator[ProgressTracker]:
    """Context manager that manages progress tracking for a job.

    Starts a background writer task that writes status.json every 5 seconds.
    On normal exit, writes final "completed" status.
    On exception, writes final "failed" status with the error message.

    Usage:
        async with track_progress(job_id, job_type, slug, bucket, logger) as tracker:
            tracker.total_scenarios = 100
            for scenario in scenarios:
                # process scenario
                tracker.increment_completed()

    Args:
        job_id: Unique job identifier.
        job_type: "generate" or "evaluate".
        project_slug: The project slug.
        s3_bucket: S3 bucket name.
        logger: Structured logger.
        interval: Seconds between S3 writes (default 5.0).

    Yields:
        ProgressTracker instance for the job logic to update.
    """
    tracker = ProgressTracker(
        job_id=job_id,
        job_type=job_type,
        project_slug=project_slug,
        s3_bucket=s3_bucket,
    )

    # Start background writer
    writer_task = asyncio.create_task(_progress_writer_loop(tracker, logger, interval))

    try:
        yield tracker
        # Normal completion
        tracker.mark_completed()
    except Exception as exc:
        # Job failed — record error in status
        error_msg = f"{type(exc).__name__}: {exc}"
        tracker.mark_failed(error_msg)
        logger.error(
            "Job failed",
            error=error_msg,
            traceback=traceback.format_exc(),
        )
        raise
    finally:
        # Stop the background writer
        writer_task.cancel()
        try:
            await writer_task
        except asyncio.CancelledError:
            pass
        # Write final status to S3
        _write_status_to_s3(tracker, logger)
        logger.info(
            "Final progress written",
            status=tracker.status,
            completed=tracker.completed_scenarios,
            failed=tracker.failed_scenarios,
            elapsed=tracker.elapsed_seconds,
        )
