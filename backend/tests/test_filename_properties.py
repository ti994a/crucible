"""Property-based tests for deterministic output filename generation.

Uses Hypothesis to verify correctness Property 11 defined in the design document.
"""

from hypothesis import given, settings, assume
from hypothesis import strategies as st

from src.filename import generate_judged_filename


# --- Strategies ---


def batch_id_strategy() -> st.SearchStrategy[str]:
    """Generate valid batch-id strings."""
    return st.text(
        alphabet=st.characters(whitelist_categories=("L", "N", "Pd")),
        min_size=1,
        max_size=40,
    ).filter(lambda s: s.strip() != "")


def model_id_strategy() -> st.SearchStrategy[str]:
    """Generate valid model-id strings (resembling Bedrock model IDs)."""
    return st.text(
        alphabet=st.characters(whitelist_categories=("L", "N", "Pd", "Po")),
        min_size=1,
        max_size=80,
    ).filter(lambda s: s.strip() != "")


def temperature_strategy() -> st.SearchStrategy[float]:
    """Generate valid temperature values."""
    return st.floats(min_value=0.0, max_value=2.0, allow_nan=False, allow_infinity=False)


json_value_st = st.one_of(
    st.booleans(),
    st.integers(min_value=-1000, max_value=1000),
    st.floats(min_value=-1000.0, max_value=1000.0, allow_nan=False, allow_infinity=False),
    st.text(min_size=0, max_size=30),
)

model_params_strategy = st.dictionaries(
    keys=st.text(min_size=1, max_size=20).filter(lambda s: s.strip() != ""),
    values=json_value_st,
    min_size=0,
    max_size=5,
)


# --- Property 11: Deterministic output filename ---
# Validates: Requirements 7.7, 7.8


class TestDeterministicFilename:
    """**Validates: Requirements 7.7, 7.8**

    Property 11: Deterministic output filename.
    For any combination of batch-id, model-id, temperature, and params-hash,
    the generated output filename should be deterministic — the same inputs
    must always produce the same filename, and different input combinations
    must produce different filenames.
    """

    @given(
        batch_id=batch_id_strategy(),
        model_id=model_id_strategy(),
        temperature=temperature_strategy(),
        params=model_params_strategy,
    )
    @settings(max_examples=100)
    def test_same_inputs_same_filename(
        self, batch_id: str, model_id: str, temperature: float, params: dict
    ):
        """Same inputs must always produce the same filename."""
        filename1 = generate_judged_filename(batch_id, model_id, temperature, params)
        filename2 = generate_judged_filename(batch_id, model_id, temperature, params)
        assert filename1 == filename2, (
            f"Same inputs produced different filenames: '{filename1}' vs '{filename2}'"
        )

    @given(
        batch_id_1=batch_id_strategy(),
        batch_id_2=batch_id_strategy(),
        model_id=model_id_strategy(),
        temperature=temperature_strategy(),
        params=model_params_strategy,
    )
    @settings(max_examples=100)
    def test_different_batch_id_different_filename(
        self, batch_id_1: str, batch_id_2: str, model_id: str, temperature: float, params: dict
    ):
        """Different batch-ids must produce different filenames."""
        assume(batch_id_1 != batch_id_2)
        filename1 = generate_judged_filename(batch_id_1, model_id, temperature, params)
        filename2 = generate_judged_filename(batch_id_2, model_id, temperature, params)
        assert filename1 != filename2, (
            f"Different batch_ids '{batch_id_1}' and '{batch_id_2}' "
            f"produced the same filename: '{filename1}'"
        )

    @given(
        batch_id=batch_id_strategy(),
        model_id_1=model_id_strategy(),
        model_id_2=model_id_strategy(),
        temperature=temperature_strategy(),
        params=model_params_strategy,
    )
    @settings(max_examples=100)
    def test_different_model_id_different_filename(
        self, batch_id: str, model_id_1: str, model_id_2: str, temperature: float, params: dict
    ):
        """Different model-ids must produce different filenames."""
        assume(model_id_1 != model_id_2)
        filename1 = generate_judged_filename(batch_id, model_id_1, temperature, params)
        filename2 = generate_judged_filename(batch_id, model_id_2, temperature, params)
        assert filename1 != filename2, (
            f"Different model_ids '{model_id_1}' and '{model_id_2}' "
            f"produced the same filename: '{filename1}'"
        )

    @given(
        batch_id=batch_id_strategy(),
        model_id=model_id_strategy(),
        temp_1=temperature_strategy(),
        temp_2=temperature_strategy(),
        params=model_params_strategy,
    )
    @settings(max_examples=100)
    def test_different_temperature_different_filename(
        self, batch_id: str, model_id: str, temp_1: float, temp_2: float, params: dict
    ):
        """Different temperatures must produce different filenames.

        Note: Due to floating point formatting (:.10g), two very close floats
        may format identically. We only assert different filenames when the
        formatted temperatures are actually different strings.
        """
        from src.filename import format_temperature

        assume(format_temperature(temp_1) != format_temperature(temp_2))
        filename1 = generate_judged_filename(batch_id, model_id, temp_1, params)
        filename2 = generate_judged_filename(batch_id, model_id, temp_2, params)
        assert filename1 != filename2, (
            f"Different temperatures {temp_1} and {temp_2} "
            f"produced the same filename: '{filename1}'"
        )

    @given(
        batch_id=batch_id_strategy(),
        model_id=model_id_strategy(),
        temperature=temperature_strategy(),
        params_1=model_params_strategy,
        params_2=model_params_strategy,
    )
    @settings(max_examples=100)
    def test_different_params_different_filename(
        self, batch_id: str, model_id: str, temperature: float, params_1: dict, params_2: dict
    ):
        """Different model-specific params must produce different filenames."""
        assume(params_1 != params_2)
        filename1 = generate_judged_filename(batch_id, model_id, temperature, params_1)
        filename2 = generate_judged_filename(batch_id, model_id, temperature, params_2)
        assert filename1 != filename2, (
            f"Different params {params_1} and {params_2} "
            f"produced the same filename: '{filename1}'"
        )

    @given(
        batch_id=batch_id_strategy(),
        model_id=model_id_strategy(),
        temperature=temperature_strategy(),
        params=model_params_strategy,
    )
    @settings(max_examples=100)
    def test_filename_ends_with_json(
        self, batch_id: str, model_id: str, temperature: float, params: dict
    ):
        """All generated filenames must end with .json extension."""
        filename = generate_judged_filename(batch_id, model_id, temperature, params)
        assert filename.endswith(".json"), (
            f"Filename should end with .json, got '{filename}'"
        )

    @given(
        batch_id=batch_id_strategy(),
        model_id=model_id_strategy(),
        temperature=temperature_strategy(),
        params=model_params_strategy,
    )
    @settings(max_examples=100)
    def test_filename_contains_all_components(
        self, batch_id: str, model_id: str, temperature: float, params: dict
    ):
        """Filename should contain batch-id, model-id, and double-underscore separators."""
        filename = generate_judged_filename(batch_id, model_id, temperature, params)
        # Format: <batch-id>__<model-id>__<temp>__<params-hash>.json
        parts = filename.replace(".json", "").split("__")
        assert len(parts) == 4, (
            f"Expected 4 parts separated by '__', got {len(parts)}: {parts}"
        )
        assert parts[0] == batch_id
        assert parts[1] == model_id
