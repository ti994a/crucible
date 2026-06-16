"""Property-based tests for schema validation rejects invalid data.

Uses Hypothesis to verify correctness Property 15 defined in the design document.
"""

import json

import pytest
from hypothesis import given, settings, assume
from hypothesis import strategies as st
from pydantic import ValidationError

from src.schemas import JudgedScenario, JudgedScenarioFile, Scenario, ScenarioBatchFile


# --- Strategies ---


def scenario_id_strategy() -> st.SearchStrategy[str]:
    """Generate valid scenario-id strings."""
    return st.text(
        alphabet=st.characters(whitelist_categories=("L", "N", "Pd")),
        min_size=1,
        max_size=30,
    ).map(lambda s: f"scn-{s}")


def valid_scenario_dict_strategy() -> st.SearchStrategy[dict]:
    """Generate a valid Scenario as a dict with correct field types and constraints."""
    compliant = st.fixed_dictionaries({
        "scenario-id": scenario_id_strategy(),
        "scenario-detail": st.text(min_size=1, max_size=200),
        "is-compliant": st.just(True),
        "non-compliant-reason": st.just(""),
    })

    non_compliant = st.fixed_dictionaries({
        "scenario-id": scenario_id_strategy(),
        "scenario-detail": st.text(min_size=1, max_size=200),
        "is-compliant": st.just(False),
        "non-compliant-reason": st.text(min_size=1, max_size=100),
    })

    return st.one_of(compliant, non_compliant)


def invalid_scenario_missing_fields_strategy() -> st.SearchStrategy[dict]:
    """Generate scenario dicts with one or more required fields missing."""
    required_fields = ["scenario-id", "scenario-detail", "is-compliant", "non-compliant-reason"]

    @st.composite
    def strategy(draw):
        # Start with a valid dict
        full_dict = draw(valid_scenario_dict_strategy())
        # Remove at least one required field
        fields_to_remove = draw(
            st.lists(
                st.sampled_from(required_fields),
                min_size=1,
                max_size=len(required_fields),
                unique=True,
            )
        )
        for field in fields_to_remove:
            del full_dict[field]
        return full_dict

    return strategy()


def invalid_scenario_wrong_types_strategy() -> st.SearchStrategy[dict]:
    """Generate scenario dicts with wrong field types.

    Note: Pydantic coerces many types (e.g., int→str, str→bool for certain values).
    We focus on types that Pydantic truly cannot coerce: lists and dicts for scalar fields,
    and non-coercible values for boolean fields.
    """

    @st.composite
    def strategy(draw):
        # Pick which field to corrupt
        field_to_corrupt = draw(st.sampled_from([
            "scenario-id", "scenario-detail", "is-compliant", "non-compliant-reason"
        ]))

        # Start with a valid dict
        base = draw(valid_scenario_dict_strategy())

        # Replace the field with a type that Pydantic cannot coerce
        if field_to_corrupt == "scenario-id":
            # str field - use list (Pydantic cannot coerce list to str)
            base["scenario-id"] = draw(
                st.lists(st.integers(), min_size=1, max_size=3)
            )
        elif field_to_corrupt == "scenario-detail":
            # str field - use list (Pydantic cannot coerce list to str)
            base["scenario-detail"] = draw(
                st.lists(st.integers(), min_size=1, max_size=3)
            )
        elif field_to_corrupt == "is-compliant":
            # bool field - use list or dict (Pydantic cannot coerce these to bool)
            base["is-compliant"] = draw(st.one_of(
                st.lists(st.integers(), min_size=1, max_size=3),
                st.dictionaries(st.text(min_size=1, max_size=5), st.integers(), min_size=1, max_size=3),
            ))
        elif field_to_corrupt == "non-compliant-reason":
            # str field - use list (Pydantic cannot coerce list to str)
            base["non-compliant-reason"] = draw(
                st.lists(st.integers(), min_size=1, max_size=3)
            )

        return base

    return strategy()


def invalid_scenario_label_inconsistency_strategy() -> st.SearchStrategy[dict]:
    """Generate scenario dicts with inconsistent ground truth labels."""

    @st.composite
    def strategy(draw):
        inconsistency = draw(st.sampled_from(["compliant_with_reason", "non_compliant_empty_reason"]))

        if inconsistency == "compliant_with_reason":
            return {
                "scenario-id": draw(scenario_id_strategy()),
                "scenario-detail": draw(st.text(min_size=1, max_size=200)),
                "is-compliant": True,
                "non-compliant-reason": draw(st.text(min_size=1, max_size=100)),
            }
        else:
            return {
                "scenario-id": draw(scenario_id_strategy()),
                "scenario-detail": draw(st.text(min_size=1, max_size=200)),
                "is-compliant": False,
                "non-compliant-reason": "",
            }

    return strategy()


# --- Property 15: Schema validation rejects invalid data ---
# Validates: Requirements 5.5, 5.6, 13.10, 13.11


class TestSchemaValidationRejectsInvalid:
    """**Validates: Requirements 5.5, 5.6, 13.10, 13.11**

    Property 15: Schema validation rejects invalid data.
    For any JSON object that does NOT conform to Scenario_Schema (missing fields,
    wrong types), the validation function should reject it and provide a descriptive
    error. For any JSON object that does conform, validation should accept it.
    """

    @given(scenario_dict=valid_scenario_dict_strategy())
    @settings(max_examples=100)
    def test_valid_scenario_accepted(self, scenario_dict: dict):
        """Valid scenario dicts should be accepted by the schema."""
        scenario = Scenario(**scenario_dict)
        assert scenario.scenario_id == scenario_dict["scenario-id"]
        assert scenario.scenario_detail == scenario_dict["scenario-detail"]
        assert scenario.is_compliant == scenario_dict["is-compliant"]
        assert scenario.non_compliant_reason == scenario_dict["non-compliant-reason"]

    @given(scenario_dict=invalid_scenario_missing_fields_strategy())
    @settings(max_examples=100)
    def test_missing_fields_rejected(self, scenario_dict: dict):
        """Scenario dicts with missing required fields must be rejected with descriptive error."""
        with pytest.raises(ValidationError) as exc_info:
            Scenario(**scenario_dict)

        # Error should contain information about missing fields
        error_str = str(exc_info.value)
        assert len(error_str) > 0, "Error message should be descriptive"

    @given(scenario_dict=invalid_scenario_wrong_types_strategy())
    @settings(max_examples=100)
    def test_wrong_types_rejected(self, scenario_dict: dict):
        """Scenario dicts with wrong field types must be rejected with descriptive error."""
        with pytest.raises(ValidationError) as exc_info:
            Scenario(**scenario_dict)

        error_str = str(exc_info.value)
        assert len(error_str) > 0, "Error message should be descriptive"

    @given(scenario_dict=invalid_scenario_label_inconsistency_strategy())
    @settings(max_examples=100)
    def test_label_inconsistency_rejected(self, scenario_dict: dict):
        """Scenario dicts with inconsistent ground truth labels must be rejected."""
        with pytest.raises(ValidationError) as exc_info:
            Scenario(**scenario_dict)

        error_str = str(exc_info.value)
        assert len(error_str) > 0, "Error message should be descriptive"

    @given(scenarios=st.lists(valid_scenario_dict_strategy(), min_size=1, max_size=10))
    @settings(max_examples=100)
    def test_valid_batch_accepted(self, scenarios: list[dict]):
        """Valid scenario batch wrapper should be accepted."""
        batch_data = {"scenarios": scenarios}
        batch = ScenarioBatchFile(**batch_data)
        assert len(batch.scenarios) == len(scenarios)

    @given(data=st.data())
    @settings(max_examples=50)
    def test_batch_with_invalid_entry_rejected(self, data):
        """A batch containing at least one invalid scenario should be rejected."""
        valid_scenarios = data.draw(
            st.lists(valid_scenario_dict_strategy(), min_size=0, max_size=5)
        )
        invalid_scenario = data.draw(invalid_scenario_missing_fields_strategy())

        # Insert invalid scenario at a random position
        all_scenarios = list(valid_scenarios)
        pos = data.draw(st.integers(min_value=0, max_value=len(all_scenarios)))
        all_scenarios.insert(pos, invalid_scenario)

        batch_data = {"scenarios": all_scenarios}
        with pytest.raises(ValidationError):
            ScenarioBatchFile(**batch_data)

    @given(data=st.data())
    @settings(max_examples=50)
    def test_judged_scenario_invalid_status_rejected(self, data):
        """JudgedScenario with invalid judged-status value should be rejected."""
        scenario_dict = data.draw(valid_scenario_dict_strategy())
        invalid_status = data.draw(
            st.text(min_size=1, max_size=20).filter(
                lambda s: s not in ("success", "failed")
            )
        )

        judged_dict = {
            **scenario_dict,
            "judged-status": invalid_status,
            "judged-compliant": True,
            "judged-compliant-reason": "some reason",
            "llm-judge-input-tokens": 100,
            "llm-judge-output-tokens": 50,
            "llm-judge-total-tokens": 150,
            "llm-judge-latency-ms": 1000,
            "judged-dtm": "2024-01-15T10:00:00.000Z",
            "llm-judge": "model-a",
            "llm-judge-temp": 0.0,
            "llm-judge-params": {},
        }

        with pytest.raises(ValidationError) as exc_info:
            JudgedScenario(**judged_dict)

        error_str = str(exc_info.value)
        assert "judged-status" in error_str or "success" in error_str or "failed" in error_str

    @given(data=st.data())
    @settings(max_examples=50)
    def test_judged_scenario_token_sum_mismatch_rejected(self, data):
        """JudgedScenario where total tokens != input + output should be rejected."""
        scenario_dict = data.draw(valid_scenario_dict_strategy())
        input_tokens = data.draw(st.integers(min_value=1, max_value=10000))
        output_tokens = data.draw(st.integers(min_value=1, max_value=10000))
        # Intentionally wrong total
        wrong_total = input_tokens + output_tokens + data.draw(
            st.integers(min_value=1, max_value=1000)
        )

        judged_dict = {
            **scenario_dict,
            "judged-status": "success",
            "judged-compliant": True,
            "judged-compliant-reason": "compliant with policy",
            "llm-judge-input-tokens": input_tokens,
            "llm-judge-output-tokens": output_tokens,
            "llm-judge-total-tokens": wrong_total,
            "llm-judge-latency-ms": 1000,
            "judged-dtm": "2024-01-15T10:00:00.000Z",
            "llm-judge": "model-a",
            "llm-judge-temp": 0.0,
            "llm-judge-params": {},
        }

        with pytest.raises(ValidationError, match="total-tokens must equal input \\+ output"):
            JudgedScenario(**judged_dict)
