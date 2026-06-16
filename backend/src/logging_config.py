"""Structured JSON logging configuration via structlog.

All log entries include a jobId correlation field for CloudWatch filtering.
Logs are emitted as JSON lines to stdout, which the awslogs Docker driver
forwards to CloudWatch.
"""

import logging
import sys

import structlog


def configure_logging(job_id: str) -> structlog.stdlib.BoundLogger:
    """Configure structlog for structured JSON output with jobId correlation.

    Args:
        job_id: The job identifier to include in every log entry.

    Returns:
        A bound logger with jobId pre-attached.
    """
    structlog.configure(
        processors=[
            structlog.contextvars.merge_contextvars,
            structlog.stdlib.add_log_level,
            structlog.processors.TimeStamper(fmt="iso", key="timestamp"),
            structlog.processors.StackInfoRenderer(),
            structlog.processors.format_exc_info,
            structlog.processors.JSONRenderer(),
        ],
        wrapper_class=structlog.stdlib.BoundLogger,
        context_class=dict,
        logger_factory=structlog.PrintLoggerFactory(file=sys.stdout),
        cache_logger_on_first_use=True,
    )

    # Suppress noisy third-party loggers
    logging.getLogger("boto3").setLevel(logging.WARNING)
    logging.getLogger("botocore").setLevel(logging.WARNING)
    logging.getLogger("aioboto3").setLevel(logging.WARNING)

    logger = structlog.get_logger()
    return logger.bind(jobId=job_id)
