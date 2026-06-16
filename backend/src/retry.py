"""Exponential backoff retry logic for Bedrock API calls.

Provides an async retry decorator that handles throttling (429),
service errors (5xx), and timeouts with exponential backoff and jitter.
Validation errors (4xx non-throttle) fail immediately without retry.

Requirements: 7.11, 7.12
"""

import asyncio
import random
from typing import Any, Callable, Awaitable

import structlog
from botocore.exceptions import ClientError

# Base delays for exponential backoff: 1s, 2s, 4s
BASE_DELAYS = [1.0, 2.0, 4.0]
MAX_RETRIES = 3


class RetryableError(Exception):
    """Raised for errors that should be retried (throttling, 5xx, timeouts)."""

    pass


class NonRetryableError(Exception):
    """Raised for errors that should NOT be retried (4xx validation errors)."""

    pass


def _is_throttling_error(error: ClientError) -> bool:
    """Check if a ClientError is a throttling/rate limit error."""
    error_code = error.response.get("Error", {}).get("Code", "")
    status_code = error.response.get("ResponseMetadata", {}).get("HTTPStatusCode", 0)

    throttling_codes = {
        "ThrottlingException",
        "TooManyRequestsException",
        "RequestLimitExceeded",
        "Throttling",
    }

    return status_code == 429 or error_code in throttling_codes


def _is_server_error(error: ClientError) -> bool:
    """Check if a ClientError is a server-side error (5xx)."""
    status_code = error.response.get("ResponseMetadata", {}).get("HTTPStatusCode", 0)
    return 500 <= status_code < 600


def _is_timeout_error(error: Exception) -> bool:
    """Check if an error is a timeout."""
    timeout_indicators = ("timed out", "timeout", "ReadTimeoutError", "ConnectTimeoutError")
    error_str = str(error).lower()
    return any(indicator.lower() in error_str for indicator in timeout_indicators)


def classify_error(error: Exception) -> str:
    """Classify an error as retryable or non-retryable.

    Returns:
        "retryable" for throttling, 5xx, and timeout errors.
        "non_retryable" for validation errors (4xx non-throttle).
        "retryable" for unknown errors (treat as transient).
    """
    if isinstance(error, ClientError):
        if _is_throttling_error(error):
            return "retryable"
        if _is_server_error(error):
            return "retryable"
        # 4xx non-throttle → validation error, fail immediately
        status_code = error.response.get("ResponseMetadata", {}).get("HTTPStatusCode", 0)
        if 400 <= status_code < 500:
            return "non_retryable"

    if _is_timeout_error(error):
        return "retryable"

    # Treat unknown errors as retryable (transient)
    return "retryable"


def _compute_backoff_with_jitter(attempt: int) -> float:
    """Compute backoff delay with jitter for a given attempt (0-indexed).

    Uses full jitter: random value between 0 and base_delay.
    Base delays: 1s, 2s, 4s for attempts 0, 1, 2.
    """
    if attempt >= len(BASE_DELAYS):
        base_delay = BASE_DELAYS[-1]
    else:
        base_delay = BASE_DELAYS[attempt]

    # Full jitter: uniform random between 0 and base_delay
    return random.uniform(0, base_delay)


async def retry_with_backoff(
    fn: Callable[..., Awaitable[Any]],
    *args: Any,
    logger: structlog.stdlib.BoundLogger | None = None,
    scenario_id: str | None = None,
    **kwargs: Any,
) -> Any:
    """Execute an async function with exponential backoff retry logic.

    Retries on throttling (429), service errors (5xx), and timeouts.
    Fails immediately on validation errors (4xx non-throttle).

    Args:
        fn: The async function to execute.
        *args: Positional arguments to pass to fn.
        logger: Optional structured logger for retry logging.
        scenario_id: Optional scenario ID for log correlation.
        **kwargs: Keyword arguments to pass to fn.

    Returns:
        The result of the function call on success.

    Raises:
        NonRetryableError: For validation errors (4xx non-throttle).
        RetryableError: After all retry attempts exhausted.
    """
    last_error: Exception | None = None

    for attempt in range(MAX_RETRIES):
        try:
            return await fn(*args, **kwargs)
        except Exception as error:
            last_error = error
            error_class = classify_error(error)

            if error_class == "non_retryable":
                if logger:
                    logger.warning(
                        "Non-retryable error, failing immediately",
                        scenario_id=scenario_id,
                        error=str(error),
                        error_type=type(error).__name__,
                    )
                raise NonRetryableError(str(error)) from error

            # Retryable error
            if attempt < MAX_RETRIES - 1:
                backoff = _compute_backoff_with_jitter(attempt)
                if logger:
                    logger.warning(
                        "Retryable error, backing off",
                        scenario_id=scenario_id,
                        attempt=attempt + 1,
                        max_retries=MAX_RETRIES,
                        backoff_seconds=round(backoff, 3),
                        error=str(error),
                        error_type=type(error).__name__,
                    )
                await asyncio.sleep(backoff)
            else:
                # Last attempt failed
                if logger:
                    logger.error(
                        "All retry attempts exhausted",
                        scenario_id=scenario_id,
                        total_attempts=MAX_RETRIES,
                        error=str(error),
                        error_type=type(error).__name__,
                    )

    raise RetryableError(
        f"All {MAX_RETRIES} retry attempts exhausted: {last_error}"
    ) from last_error


def build_failed_judgment_fields() -> dict:
    """Build the judgment fields for a failed scenario.

    Returns a dict with the fields to set when all retries are exhausted
    or a non-retryable error occurs:
    - judged-status: "failed"
    - judged-compliant: None (null)
    - judged-compliant-reason: None (null)
    """
    return {
        "judged-status": "failed",
        "judged-compliant": None,
        "judged-compliant-reason": None,
    }
