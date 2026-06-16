"""Unit tests for the exponential backoff retry module."""

import asyncio
from unittest.mock import AsyncMock, patch

import pytest
from botocore.exceptions import ClientError

from src.retry import (
    BASE_DELAYS,
    MAX_RETRIES,
    NonRetryableError,
    RetryableError,
    _compute_backoff_with_jitter,
    _is_server_error,
    _is_throttling_error,
    _is_timeout_error,
    build_failed_judgment_fields,
    classify_error,
    retry_with_backoff,
)


def _make_client_error(status_code: int, code: str = "SomeError") -> ClientError:
    """Create a botocore ClientError with a given HTTP status code."""
    return ClientError(
        error_response={
            "Error": {"Code": code, "Message": "test error"},
            "ResponseMetadata": {"HTTPStatusCode": status_code},
        },
        operation_name="TestOp",
    )


class TestErrorClassification:
    """Tests for error classification logic."""

    def test_throttling_by_status_code(self):
        error = _make_client_error(429, "TooManyRequestsException")
        assert classify_error(error) == "retryable"

    def test_throttling_by_error_code(self):
        error = _make_client_error(400, "ThrottlingException")
        assert classify_error(error) == "retryable"

    def test_server_error_500(self):
        error = _make_client_error(500, "InternalServerError")
        assert classify_error(error) == "retryable"

    def test_server_error_503(self):
        error = _make_client_error(503, "ServiceUnavailable")
        assert classify_error(error) == "retryable"

    def test_validation_error_400(self):
        error = _make_client_error(400, "ValidationException")
        assert classify_error(error) == "non_retryable"

    def test_validation_error_403(self):
        error = _make_client_error(403, "AccessDeniedException")
        assert classify_error(error) == "non_retryable"

    def test_timeout_error(self):
        error = Exception("Connection timed out")
        assert classify_error(error) == "retryable"

    def test_read_timeout_error(self):
        error = Exception("ReadTimeoutError: read timed out")
        assert classify_error(error) == "retryable"

    def test_unknown_error_treated_as_retryable(self):
        error = RuntimeError("something unexpected")
        assert classify_error(error) == "retryable"


class TestIsThrottlingError:
    def test_429_status(self):
        error = _make_client_error(429)
        assert _is_throttling_error(error) is True

    def test_throttling_exception_code(self):
        error = _make_client_error(400, "ThrottlingException")
        assert _is_throttling_error(error) is True

    def test_non_throttle_400(self):
        error = _make_client_error(400, "ValidationException")
        assert _is_throttling_error(error) is False


class TestIsServerError:
    def test_500(self):
        error = _make_client_error(500)
        assert _is_server_error(error) is True

    def test_502(self):
        error = _make_client_error(502)
        assert _is_server_error(error) is True

    def test_400_not_server(self):
        error = _make_client_error(400)
        assert _is_server_error(error) is False


class TestIsTimeoutError:
    def test_timeout_message(self):
        assert _is_timeout_error(Exception("timed out")) is True

    def test_connect_timeout(self):
        assert _is_timeout_error(Exception("ConnectTimeoutError")) is True

    def test_non_timeout(self):
        assert _is_timeout_error(Exception("access denied")) is False


class TestBackoffWithJitter:
    def test_attempt_0_within_bounds(self):
        for _ in range(100):
            delay = _compute_backoff_with_jitter(0)
            assert 0 <= delay <= BASE_DELAYS[0]

    def test_attempt_1_within_bounds(self):
        for _ in range(100):
            delay = _compute_backoff_with_jitter(1)
            assert 0 <= delay <= BASE_DELAYS[1]

    def test_attempt_2_within_bounds(self):
        for _ in range(100):
            delay = _compute_backoff_with_jitter(2)
            assert 0 <= delay <= BASE_DELAYS[2]

    def test_attempt_beyond_max_uses_last_delay(self):
        for _ in range(100):
            delay = _compute_backoff_with_jitter(5)
            assert 0 <= delay <= BASE_DELAYS[-1]


class TestRetryWithBackoff:
    @pytest.mark.asyncio
    async def test_success_on_first_attempt(self):
        fn = AsyncMock(return_value="result")
        result = await retry_with_backoff(fn)
        assert result == "result"
        assert fn.call_count == 1

    @pytest.mark.asyncio
    async def test_success_after_retries(self):
        fn = AsyncMock(
            side_effect=[
                _make_client_error(429, "ThrottlingException"),
                _make_client_error(500, "InternalServerError"),
                "success",
            ]
        )
        with patch("src.retry.asyncio.sleep", new_callable=AsyncMock):
            result = await retry_with_backoff(fn)
        assert result == "success"
        assert fn.call_count == 3

    @pytest.mark.asyncio
    async def test_all_retries_exhausted_raises_retryable_error(self):
        fn = AsyncMock(
            side_effect=[
                _make_client_error(500, "InternalServerError"),
                _make_client_error(500, "InternalServerError"),
                _make_client_error(500, "InternalServerError"),
            ]
        )
        with patch("src.retry.asyncio.sleep", new_callable=AsyncMock):
            with pytest.raises(RetryableError, match="All 3 retry attempts exhausted"):
                await retry_with_backoff(fn)
        assert fn.call_count == MAX_RETRIES

    @pytest.mark.asyncio
    async def test_non_retryable_fails_immediately(self):
        fn = AsyncMock(side_effect=_make_client_error(400, "ValidationException"))
        with pytest.raises(NonRetryableError):
            await retry_with_backoff(fn)
        assert fn.call_count == 1

    @pytest.mark.asyncio
    async def test_timeout_is_retried(self):
        fn = AsyncMock(
            side_effect=[
                Exception("Connection timed out"),
                "ok",
            ]
        )
        with patch("src.retry.asyncio.sleep", new_callable=AsyncMock):
            result = await retry_with_backoff(fn)
        assert result == "ok"
        assert fn.call_count == 2

    @pytest.mark.asyncio
    async def test_logging_on_retry(self):
        import structlog

        logger = structlog.get_logger().bind(jobId="test-job")
        fn = AsyncMock(
            side_effect=[
                _make_client_error(429, "ThrottlingException"),
                "done",
            ]
        )
        with patch("src.retry.asyncio.sleep", new_callable=AsyncMock):
            result = await retry_with_backoff(
                fn, logger=logger, scenario_id="scn-001"
            )
        assert result == "done"

    @pytest.mark.asyncio
    async def test_backoff_sleep_called_between_retries(self):
        fn = AsyncMock(
            side_effect=[
                _make_client_error(500, "InternalServerError"),
                _make_client_error(500, "InternalServerError"),
                "ok",
            ]
        )
        with patch("src.retry.asyncio.sleep", new_callable=AsyncMock) as mock_sleep:
            await retry_with_backoff(fn)
        # Should have slept twice (between attempt 1→2 and 2→3)
        assert mock_sleep.call_count == 2


class TestBuildFailedJudgmentFields:
    def test_returns_correct_fields(self):
        fields = build_failed_judgment_fields()
        assert fields["judged-status"] == "failed"
        assert fields["judged-compliant"] is None
        assert fields["judged-compliant-reason"] is None

    def test_returns_exactly_three_keys(self):
        fields = build_failed_judgment_fields()
        assert len(fields) == 3
