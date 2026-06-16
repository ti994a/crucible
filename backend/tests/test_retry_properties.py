"""Property-based tests for retry backoff timing and failure recording.

Uses Hypothesis to verify correctness Property 12 defined in the design document.
"""

import asyncio
from unittest.mock import AsyncMock, patch

from hypothesis import given, settings
from hypothesis import strategies as st

from src.retry import (
    BASE_DELAYS,
    MAX_RETRIES,
    RetryableError,
    _compute_backoff_with_jitter,
    build_failed_judgment_fields,
    retry_with_backoff,
)


# --- Strategies ---


def failure_count_strategy() -> st.SearchStrategy[int]:
    """Generate failure counts from 1 to MAX_RETRIES."""
    return st.integers(min_value=1, max_value=MAX_RETRIES)


def attempt_index_strategy() -> st.SearchStrategy[int]:
    """Generate valid attempt indices (0-indexed)."""
    return st.integers(min_value=0, max_value=MAX_RETRIES - 1)


def _run_async(coro):
    """Run an async coroutine in a new event loop (compatible with all test runners)."""
    loop = asyncio.new_event_loop()
    try:
        return loop.run_until_complete(coro)
    finally:
        loop.close()


# --- Property 12: Retry backoff timing and failure recording ---
# Validates: Requirements 7.11, 7.12


class TestRetryBackoffProperties:
    """**Validates: Requirements 7.11, 7.12**

    Property 12: Retry backoff timing and failure recording.
    For any sequence of consecutive invocation failures (up to max retries = 3),
    the delay between retries should follow exponential backoff (base × 2^attempt)
    with jitter. After 3 failed attempts, the scenario should be recorded with
    judged-status="failed", judged-compliant=null, judged-compliant-reason=null,
    and processing should continue with the next scenario.
    """

    @given(attempt=attempt_index_strategy())
    @settings(max_examples=100)
    def test_backoff_within_exponential_bounds(self, attempt: int):
        """Verify backoff delay is bounded by base × 2^attempt pattern.

        BASE_DELAYS = [1.0, 2.0, 4.0] which is base(1.0) × 2^attempt.
        With full jitter, actual delay is in [0, base_delay].
        """
        expected_max = BASE_DELAYS[min(attempt, len(BASE_DELAYS) - 1)]

        # Run multiple samples to verify bounds
        for _ in range(50):
            delay = _compute_backoff_with_jitter(attempt)
            assert 0 <= delay <= expected_max, (
                f"Backoff for attempt {attempt} should be in [0, {expected_max}], "
                f"got {delay}"
            )

    @given(attempt=attempt_index_strategy())
    @settings(max_examples=100)
    def test_backoff_follows_exponential_pattern(self, attempt: int):
        """Verify the base delays follow exponential pattern: base × 2^attempt."""
        # BASE_DELAYS should be [1.0, 2.0, 4.0] = 1.0 * 2^0, 1.0 * 2^1, 1.0 * 2^2
        base = 1.0
        if attempt < len(BASE_DELAYS):
            expected_base_delay = base * (2 ** attempt)
            assert BASE_DELAYS[attempt] == expected_base_delay, (
                f"BASE_DELAYS[{attempt}] should be {expected_base_delay}, "
                f"got {BASE_DELAYS[attempt]}"
            )

    @given(n_failures=st.just(MAX_RETRIES))
    @settings(max_examples=50)
    def test_all_retries_exhausted_raises(self, n_failures: int):
        """After MAX_RETRIES consecutive failures, RetryableError is raised."""
        errors = [RuntimeError(f"failure {i}") for i in range(n_failures)]
        fn = AsyncMock(side_effect=errors)

        async def run():
            with patch("src.retry.asyncio.sleep", new_callable=AsyncMock):
                try:
                    await retry_with_backoff(fn)
                    return None
                except RetryableError as e:
                    return e

        error = _run_async(run())
        assert error is not None, "Expected RetryableError after all retries exhausted"
        assert fn.call_count == MAX_RETRIES

    @given(n_failures=st.just(MAX_RETRIES))
    @settings(max_examples=50)
    def test_failed_judgment_fields_after_exhaustion(self, n_failures: int):
        """After 3 failures, judged-status='failed', judged-compliant=null,
        judged-compliant-reason=null."""
        fields = build_failed_judgment_fields()

        assert fields["judged-status"] == "failed", (
            f"Expected judged-status='failed', got '{fields['judged-status']}'"
        )
        assert fields["judged-compliant"] is None, (
            f"Expected judged-compliant=null, got {fields['judged-compliant']}"
        )
        assert fields["judged-compliant-reason"] is None, (
            f"Expected judged-compliant-reason=null, got {fields['judged-compliant-reason']}"
        )

    @given(
        n_failures=st.integers(min_value=1, max_value=MAX_RETRIES - 1),
    )
    @settings(max_examples=50)
    def test_processing_continues_after_partial_failures(self, n_failures: int):
        """Verify that after fewer than MAX_RETRIES failures followed by success,
        processing continues normally (returns result)."""
        side_effects = [RuntimeError(f"failure {i}") for i in range(n_failures)]
        side_effects.append("success_result")
        fn = AsyncMock(side_effect=side_effects)

        async def run():
            with patch("src.retry.asyncio.sleep", new_callable=AsyncMock):
                return await retry_with_backoff(fn)

        result = _run_async(run())
        assert result == "success_result"
        assert fn.call_count == n_failures + 1

    @given(n_failures=st.just(MAX_RETRIES))
    @settings(max_examples=50)
    def test_sleep_called_between_retries(self, n_failures: int):
        """Verify sleep is called between retry attempts (n-1 times for n attempts)."""
        errors = [RuntimeError(f"failure {i}") for i in range(n_failures)]
        fn = AsyncMock(side_effect=errors)

        async def run():
            with patch("src.retry.asyncio.sleep", new_callable=AsyncMock) as mock_sleep:
                try:
                    await retry_with_backoff(fn)
                except RetryableError:
                    pass
                return mock_sleep.call_count

        sleep_count = _run_async(run())
        # Sleep is called between attempts: MAX_RETRIES - 1 times
        assert sleep_count == MAX_RETRIES - 1, (
            f"Expected {MAX_RETRIES - 1} sleep calls, got {sleep_count}"
        )

    @given(attempt=attempt_index_strategy())
    @settings(max_examples=100)
    def test_jitter_produces_variation(self, attempt: int):
        """Verify jitter produces different delays (non-deterministic)."""
        delays = {_compute_backoff_with_jitter(attempt) for _ in range(20)}
        # With 20 samples and full jitter, we should get at least 2 distinct values
        # (probability of all 20 being identical is astronomically low)
        assert len(delays) > 1, (
            f"Expected jitter to produce variation for attempt {attempt}, "
            f"but got only {len(delays)} distinct value(s)"
        )
