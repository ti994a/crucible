"""Property-based tests for Scenario and ScenarioBatchFile schemas.

Uses Hypothesis to verify correctness properties defined in the design document.
"""

import json

from hypothesis import given, settings
from hypothesis import strategies as st

from src.schemas import Scenario, ScenarioBatchFile


# --- Strategies ---


def scenario_id_strategy() -> st.SearchStrategy[str]:
    """Generate unique scenario-id strings."""
    return st.text(
        alphabet=st.characters(whitelist_categories=("L", "N", "Pd")),
        min_size=1,
        max_size=30,
    ).map(lambda s: f"scn-{s}")


def valid_scenario_strategy(scenario_id: st.SearchStrategy[str] | None = None) -> st.SearchStrategy[Scenario]:
    """Generate a valid Scenario with consistent ground truth labels."""
    if scenario_id is None:
        scenario_id = scenario_id_strategy()

    compliant_scenario = st.builds(
        Scenario,
        scenario_id=scenario_id,
        scenario_detail=st.text(min_size=1, max_size=200),
        is_compliant=st.just(True),
        non_compliant_reason=st.just(""),
    )

    non_compliant_scenario = st.builds(
        Scenario,
        scenario_id=scenario_id,
        scenario_detail=st.text(min_size=1, max_size=200),
        is_compliant=st.just(False),
        non_compliant_reason=st.text(min_size=1, max_size=100),
    )

    return st.one_of(compliant_scenario, non_compliant_scenario)


def unique_scenario_list_strategy(
    min_size: int = 1, max_size: int = 20
) -> st.SearchStrategy[list[Scenario]]:
    """Generate a list of Scenarios with guaranteed unique scenario-ids."""
    return st.lists(
        scenario_id_strategy(),
        min_size=min_size,
        max_size=max_size,
        unique=True,
    ).flatmap(
        lambda ids: st.tuples(
            *[valid_scenario_strategy(st.just(sid)) for sid in ids]
        ).map(list)
    )


def scenario_batch_strategy(
    min_size: int = 1, max_size: int = 20
) -> st.SearchStrategy[ScenarioBatchFile]:
    """Generate a valid ScenarioBatchFile with unique scenario-ids."""
    return unique_scenario_list_strategy(min_size=min_size, max_size=max_size).map(
        lambda scenarios: ScenarioBatchFile(scenarios=scenarios)
    )


# --- Property 3: Unique scenario-id within a batch ---
# Validates: Requirements 3.7, 5.3


@given(batch=scenario_batch_strategy(min_size=1, max_size=50))
@settings(max_examples=100)
def test_unique_scenario_ids_in_batch(batch: ScenarioBatchFile):
    """**Validates: Requirements 3.7, 5.3**

    Property 3: For any Scenario_Batch containing N scenarios, all N
    scenario-id values must be distinct strings with no duplicates.
    """
    ids = [s.scenario_id for s in batch.scenarios]
    assert len(ids) == len(set(ids)), (
        f"Duplicate scenario-ids found: batch has {len(ids)} scenarios "
        f"but only {len(set(ids))} unique ids"
    )


@given(batch=scenario_batch_strategy(min_size=2, max_size=50))
@settings(max_examples=100)
def test_duplicate_ids_are_detectable(batch: ScenarioBatchFile):
    """**Validates: Requirements 3.7, 5.3**

    Property 3 (corollary): When a batch is constructed with unique IDs,
    creating a modified batch where two scenarios share an ID should be
    detectable by checking for duplicates in the id list.

    Note: The ScenarioBatchFile schema does not enforce uniqueness at the
    Pydantic level — this property documents the expected behavior that
    generators must uphold, and that consumers can verify.
    """
    # The batch has unique IDs by construction
    ids = [s.scenario_id for s in batch.scenarios]
    assert len(ids) == len(set(ids))

    # Simulate a duplicate by replacing the last scenario's ID with the first's
    scenarios_data = [
        s.model_dump(by_alias=True) for s in batch.scenarios
    ]
    scenarios_data[-1]["scenario-id"] = scenarios_data[0]["scenario-id"]

    # The duplicate should be detectable
    duplicated_ids = [s["scenario-id"] for s in scenarios_data]
    assert len(duplicated_ids) != len(set(duplicated_ids)), (
        "Expected duplicate to be detectable but all IDs appear unique"
    )


@given(
    data=st.data(),
    n=st.integers(min_value=1, max_value=30),
)
@settings(max_examples=50)
def test_batch_size_matches_id_count(data, n: int):
    """**Validates: Requirements 3.7, 5.3**

    Property 3 (size invariant): For any batch of N scenarios, there must
    be exactly N distinct scenario-id values.
    """
    batch = data.draw(scenario_batch_strategy(min_size=n, max_size=n))
    ids = [s.scenario_id for s in batch.scenarios]

    # Exactly N scenarios
    assert len(batch.scenarios) == n
    # Exactly N distinct IDs
    assert len(set(ids)) == n


# --- Property 2: Ground truth label consistency ---
# Validates: Requirements 4.1, 4.2, 4.3


non_empty_reason_st = st.text(min_size=1, max_size=100)


@given(
    scenario_id=scenario_id_strategy(),
    scenario_detail=st.text(min_size=1, max_size=200),
    reason=non_empty_reason_st,
)
@settings(max_examples=100)
def test_compliant_with_non_empty_reason_raises(
    scenario_id: str, scenario_detail: str, reason: str
):
    """**Validates: Requirements 4.1, 4.2, 4.3**

    Property 2: Compliant scenarios (is-compliant=True) with a non-empty
    non-compliant-reason must be rejected by the model validator.
    """
    import pytest
    from pydantic import ValidationError

    with pytest.raises(ValidationError, match="Compliant scenario must have empty non-compliant-reason"):
        Scenario(
            scenario_id=scenario_id,
            scenario_detail=scenario_detail,
            is_compliant=True,
            non_compliant_reason=reason,
        )


@given(
    scenario_id=scenario_id_strategy(),
    scenario_detail=st.text(min_size=1, max_size=200),
)
@settings(max_examples=100)
def test_non_compliant_with_empty_reason_raises(
    scenario_id: str, scenario_detail: str
):
    """**Validates: Requirements 4.1, 4.2, 4.3**

    Property 2: Non-compliant scenarios (is-compliant=False) with an empty
    non-compliant-reason must be rejected by the model validator.
    """
    import pytest
    from pydantic import ValidationError

    with pytest.raises(ValidationError, match="Non-compliant scenario must have non-empty reason"):
        Scenario(
            scenario_id=scenario_id,
            scenario_detail=scenario_detail,
            is_compliant=False,
            non_compliant_reason="",
        )


@given(scenario=valid_scenario_strategy())
@settings(max_examples=100)
def test_valid_label_combinations_pass(scenario: Scenario):
    """**Validates: Requirements 4.1, 4.2, 4.3**

    Property 2: Valid combinations (compliant + empty reason, or
    non-compliant + non-empty reason) must pass validation and maintain
    the ground truth label consistency invariant.
    """
    if scenario.is_compliant:
        assert scenario.non_compliant_reason == "", (
            f"Compliant scenario should have empty reason, got: '{scenario.non_compliant_reason}'"
        )
    else:
        assert scenario.non_compliant_reason != "", (
            "Non-compliant scenario should have non-empty reason"
        )
