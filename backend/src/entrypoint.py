"""Fargate container entrypoint.

Reads environment variables to determine the job type and dispatches
to the appropriate handler (generate or evaluate).

Environment variables:
    JOB_TYPE: "generate" or "evaluate"
    PROJECT_SLUG: The project identifier
    JOB_ID: Unique job identifier for progress tracking
    BATCH_ID: The scenario batch identifier
    S3_BUCKET: S3 bucket name for all project data
"""

import os
import sys

from src.logging_config import configure_logging


def get_required_env(name: str) -> str:
    """Read a required environment variable or exit with an error."""
    value = os.environ.get(name)
    if not value:
        print(f'{{"level": "error", "message": "Missing required environment variable: {name}"}}')
        sys.exit(1)
    return value


def main() -> None:
    """Main entrypoint: read config from environment and dispatch to handler."""
    job_type = get_required_env("JOB_TYPE")
    project_slug = get_required_env("PROJECT_SLUG")
    job_id = get_required_env("JOB_ID")
    batch_id = get_required_env("BATCH_ID")
    s3_bucket = get_required_env("S3_BUCKET")

    logger = configure_logging(job_id)

    logger.info(
        "Job started",
        jobType=job_type,
        projectSlug=project_slug,
        batchId=batch_id,
        s3Bucket=s3_bucket,
    )

    try:
        if job_type == "generate":
            from src.generator import run_generation

            run_generation(
                project_slug=project_slug,
                job_id=job_id,
                batch_id=batch_id,
                s3_bucket=s3_bucket,
                logger=logger,
            )
        elif job_type == "evaluate":
            from src.evaluator import run_evaluation

            run_evaluation(
                project_slug=project_slug,
                job_id=job_id,
                batch_id=batch_id,
                s3_bucket=s3_bucket,
                logger=logger,
            )
        else:
            logger.error("Unknown JOB_TYPE", jobType=job_type)
            sys.exit(1)
    except Exception:
        logger.exception("Job failed with unhandled exception")
        sys.exit(1)

    logger.info("Job completed successfully", jobType=job_type)


if __name__ == "__main__":
    main()
