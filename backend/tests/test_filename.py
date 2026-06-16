"""Unit tests for deterministic output filename generation."""

import pytest

from src.filename import (
    compute_params_hash,
    format_temperature,
    generate_judged_filename,
    generate_judged_s3_key,
)


class TestComputeParamsHash:
    """Tests for the params hash computation."""

    def test_empty_dict_produces_consistent_hash(self):
        """Empty dict always produces the same hash."""
        hash1 = compute_params_hash({})
        hash2 = compute_params_hash({})
        assert hash1 == hash2

    def test_same_params_same_hash(self):
        """Identical params produce identical hash."""
        params = {"deepReasoning": True, "temperature": 0.5}
        assert compute_params_hash(params) == compute_params_hash(params)

    def test_different_params_different_hash(self):
        """Different params produce different hashes."""
        hash1 = compute_params_hash({"deepReasoning": True})
        hash2 = compute_params_hash({"deepReasoning": False})
        assert hash1 != hash2

    def test_key_order_does_not_matter(self):
        """Dict key insertion order does not affect hash."""
        params_a = {"a": 1, "b": 2, "c": 3}
        params_b = {"c": 3, "a": 1, "b": 2}
        assert compute_params_hash(params_a) == compute_params_hash(params_b)

    def test_hash_is_8_chars(self):
        """Hash output is always 8 hex characters."""
        assert len(compute_params_hash({})) == 8
        assert len(compute_params_hash({"key": "value"})) == 8

    def test_hash_is_hex(self):
        """Hash output contains only hex characters."""
        result = compute_params_hash({"foo": "bar"})
        assert all(c in "0123456789abcdef" for c in result)


class TestFormatTemperature:
    """Tests for temperature formatting."""

    def test_zero(self):
        assert format_temperature(0.0) == "0.0"

    def test_one(self):
        assert format_temperature(1.0) == "1.0"

    def test_fractional(self):
        assert format_temperature(0.7) == "0.7"

    def test_small_fraction(self):
        assert format_temperature(0.01) == "0.01"

    def test_integer_like(self):
        """Integer-like floats still get a decimal place."""
        assert format_temperature(2.0) == "2.0"


class TestGenerateJudgedFilename:
    """Tests for the full filename generation."""

    def test_basic_format(self):
        """Filename follows expected format."""
        filename = generate_judged_filename(
            batch_id="batch-001",
            model_id="anthropic.claude-3-sonnet-20240229-v1:0",
            temperature=0.0,
            model_specific_params={},
        )
        assert filename.startswith("batch-001__anthropic.claude-3-sonnet-20240229-v1:0__0.0__")
        assert filename.endswith(".json")

    def test_deterministic(self):
        """Same inputs always produce same filename."""
        args = {
            "batch_id": "batch-abc",
            "model_id": "amazon.nova-pro-v1:0",
            "temperature": 0.7,
            "model_specific_params": {"deepReasoning": True},
        }
        assert generate_judged_filename(**args) == generate_judged_filename(**args)

    def test_different_batch_id(self):
        """Different batch IDs produce different filenames."""
        common = {
            "model_id": "model-a",
            "temperature": 0.0,
            "model_specific_params": {},
        }
        f1 = generate_judged_filename(batch_id="batch-1", **common)
        f2 = generate_judged_filename(batch_id="batch-2", **common)
        assert f1 != f2

    def test_different_temperature(self):
        """Different temperatures produce different filenames."""
        common = {
            "batch_id": "batch-1",
            "model_id": "model-a",
            "model_specific_params": {},
        }
        f1 = generate_judged_filename(temperature=0.0, **common)
        f2 = generate_judged_filename(temperature=0.7, **common)
        assert f1 != f2

    def test_different_model_specific_params(self):
        """Different model-specific params produce different filenames."""
        common = {
            "batch_id": "batch-1",
            "model_id": "model-a",
            "temperature": 0.0,
        }
        f1 = generate_judged_filename(model_specific_params={}, **common)
        f2 = generate_judged_filename(model_specific_params={"deepReasoning": True}, **common)
        assert f1 != f2


class TestGenerateJudgedS3Key:
    """Tests for the full S3 key generation."""

    def test_correct_prefix(self):
        """S3 key has correct project path prefix."""
        key = generate_judged_s3_key(
            project_slug="my-project",
            batch_id="batch-001",
            model_id="model-a",
            temperature=0.0,
            model_specific_params={},
        )
        assert key.startswith("projects/my-project/judged-scenarios/")
        assert key.endswith(".json")

    def test_contains_filename(self):
        """S3 key contains the generated filename."""
        key = generate_judged_s3_key(
            project_slug="test-proj",
            batch_id="batch-x",
            model_id="model-b",
            temperature=0.5,
            model_specific_params={"a": 1},
        )
        filename = generate_judged_filename(
            batch_id="batch-x",
            model_id="model-b",
            temperature=0.5,
            model_specific_params={"a": 1},
        )
        assert key == f"projects/test-proj/judged-scenarios/{filename}"
