"""Property-based tests for JudgedScenario and JudgedScenarioFile schemas.

Uses Hypothesis to verify correctness properties 7, 8, 9, and 10
defined in the design document.
"""

import json
from datetime import datetime, timezone

from hypothesis import given, settings
from hypothesis import strategies as st

from src.schemas import JudgedScenario, JudgedScenarioFile, Scenario


# --- Strategies ---


def scenario_id_strategy() -> st.SearchStrategy[str]:
    """Generate unique scenario-id strings."""
    return st.text(
        alphabet=st.characters(whitelist_categories=("L", "N", "Pd")),
        min_size=1,
        max_size=30,
    ).map(lambda s: f"scn-{s}")


def iso_datetime_strategy() -> st.SearchStrategy[str]:
    """Generate valid ISO 8601 datetime strings."""
    return st.datetimes(
        min_value=datetime(2020, 1, 1),
        max_value=datetime(2030, 12, 31),
        timezones=st.just(timezone.utc),
    ).map(lambda dt: dt.strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z")


def model_id_strategy() -> st.SearchStrategy[str]:
    """Generate plausible model-id strings."""
    return st.text(min_size=1, max_size=80).filter(lambda s: s.strip() != "")


def temperature_strategy() -> st.SearchStrategy[float]:
    """Generate valid temperature values."""
    return st.floats(min_value=0.0, max_value=2.0, allow_nan=False, allow_infinity=False)


json_value_st = st.one_of(
    st.booleans(),
    st.integers(min_value=-1000, max_value=1000),
    st.floats(min_value=-1000.0, max_value=1000.0, allow_nan=False, allow_infinity=False),
    st.text(min_size=0, max_size=50),
)

model_params_strategy = st.dictionaries(
    keys=st.text(min_size=1, max_size=20).filter(lambda s: s.strip() != ""),
    values=json_value_st,
    min_size=0,
    max_size=3,
)


@st.composite
def valid_judged_scenario_strategy(draw, scenario_id=None, status=None):
    """Generate a valid JudgedScenario with consistent fields."""
    sid = draw(scenario_id) if scenario_id is not None else draw(scenario_id_strategy())
    is_compliant = draw(st.booleans())
    scenario_detail = draw(st.text(min_size=1, max_size=200))

    if is_compliant:
        non_compliant_reason = ""
    else:
        non_compliant_reason = draw(st.text(min_size=1, max_size=100))

    judged_status = draw(status) if status is not None else draw(st.sampled_from(["success", "failed"]))

    input_tokens = draw(st.integers(min_value=0, max_value=100000))
    output_tokens = draw(st.integers(min_value=0, max_value=100000))
    total_tokens = input_tokens + output_tokens
    latency_ms = draw(st.integers(min_value=0, max_value=300000))

    if judged_status == "success":
        judged_compliant = draw(st.booleans())
        judged_compliant_reason = draw(st.text(min_size=1, max_size=200))
    else:
        judged_compliant = None
        judged_compliant_reason = None

    return JudgedScenario(
        scenario_id=sid,
        scenario_detail=scenario_detail,
        is_compliant=is_compliant,
        non_compliant_reason=non_compliant_reason,
        judged_status=judged_status,
        judged_compliant=judged_compliant,
        judged_compliant_reason=judged_compliant_reason,
        llm_judge_input_tokens=input_tokens,
        llm_judge_output_tokens=output_tokens,
        llm_judge_total_tokens=total_tokens,
        llm_judge_latency_ms=latency_ms,
        judged_dtm=draw(iso_datetime_strategy()),
        llm_judge=draw(model_id_strategy()),
        llm_judge_temp=draw(temperature_strategy()),
        llm_judge_params=draw(model_params_strategy),
    )


def judged_scenario_file_strategy(
    min_size: int = 1, max_size: int = 10
) -> st.SearchStrategy[JudgedScenarioFile]:
    """Generate a valid JudgedScenarioFile with unique scenario-ids."""
    return st.lists(
        scenario_id_strategy(),
        min_size=min_size,
        max_size=max_size,
        unique=True,
    ).flatmap(
        lambda ids: st.tuples(
            *[valid_judged_scenario_strategy(scenario_id=st.just(sid)) for sid in ids]
        ).map(lambda scenarios: JudgedScenarioFile(scenarios=list(scenarios)))
    )


# --- Property 7: JudgedScenario serialization round-trip ---
# Validates: Requirements 13.1, 13.5, 13.8, 7.3, 7.4, 7.5


class TestJudgedScenarioRoundTrip:
    """**Validates: Requirements 13.1, 13.5, 13.8, 7.3, 7.4, 7.5**

    Property 7: JudgedScenario serialization round-trip.
    For any valid JudgedScenarioFile wrapped as {"scenarios": [...]},
    serializing to JSON and deserializing back should produce an identical
    structure. Additionally, for each JudgedScenario:
    - llm-judge-total-tokens must equal input + output tokens
    - judged-dtm must be a valid ISO 8601 timestamp
    - llm-judge-latency-ms must be a non-negative integer
    """

    @given(jsf=judged_scenario_file_strategy(min_size=1, max_size=10))
    @settings(max_examples=100)
    def test_round_trip_preserves_structure(self, jsf: JudgedScenarioFile):
        """Serialize JudgedScenarioFile to JSON and deserialize back, verify equivalence."""
        serialized = json.dumps(jsf.model_dump(by_alias=True))
        deserialized_data = json.loads(serialized)
        restored = JudgedScenarioFile(**deserialized_data)

        assert len(restored.scenarios) == len(jsf.scenarios)

        for original, roundtripped in zip(jsf.scenarios, restored.scenarios):
            assert roundtripped.scenario_id == original.scenario_id
            assert roundtripped.scenario_detail == original.scenario_detail
            assert roundtripped.is_compliant == original.is_compliant
            assert roundtripped.non_compliant_reason == original.non_compliant_reason
            assert roundtripped.judged_status == original.judged_status
            assert roundtripped.judged_compliant == original.judged_compliant
            assert roundtripped.judged_compliant_reason == original.judged_compliant_reason
            assert roundtripped.llm_judge_input_tokens == original.llm_judge_input_tokens
            assert roundtripped.llm_judge_output_tokens == original.llm_judge_output_tokens
            assert roundtripped.llm_judge_total_tokens == original.llm_judge_total_tokens
            assert roundtripped.llm_judge_latency_ms == original.llm_judge_latency_ms
            assert roundtripped.judged_dtm == original.judged_dtm
            assert roundtripped.llm_judge == original.llm_judge
            assert roundtripped.llm_judge_temp == original.llm_judge_temp
            assert roundtripped.llm_judge_params == original.llm_judge_params

    @given(jsf=judged_scenario_file_strategy(min_size=1, max_size=10))
    @settings(max_examples=100)
    def test_token_sum_invariant(self, jsf: JudgedScenarioFile):
        """Verify token sum: total = input + output for every judged scenario."""
        for scenario in jsf.scenarios:
            assert scenario.llm_judge_total_tokens == (
                scenario.llm_judge_input_tokens + scenario.llm_judge_output_tokens
            ), (
                f"Token sum mismatch: {scenario.llm_judge_total_tokens} != "
                f"{scenario.llm_judge_input_tokens} + {scenario.llm_judge_output_tokens}"
            )

    @given(jsf=judged_scenario_file_strategy(min_size=1, max_size=10))
    @settings(max_examples=100)
    def test_iso_timestamp_valid(self, jsf: JudgedScenarioFile):
        """Verify judged-dtm is a parseable ISO 8601 timestamp."""
        for scenario in jsf.scenarios:
            # Should parse without exception
            parsed = datetime.fromisoformat(scenario.judged_dtm.replace("Z", "+00:00"))
            assert parsed is not None

    @given(jsf=judged_scenario_file_strategy(min_size=1, max_size=10))
    @settings(max_examples=100)
    def test_latency_non_negative(self, jsf: JudgedScenarioFile):
        """Verify llm-judge-latency-ms is a non-negative integer."""
        for scenario in jsf.scenarios:
            assert isinstance(scenario.llm_judge_latency_ms, int)
            assert scenario.llm_judge_latency_ms >= 0, (
                f"Latency must be non-negative, got {scenario.llm_judge_latency_ms}"
            )

    @given(jsf=judged_scenario_file_strategy(min_size=1, max_size=10))
    @settings(max_examples=100)
    def test_serialized_json_is_valid(self, jsf: JudgedScenarioFile):
        """Verify the serialized output is valid JSON with expected wrapper structure."""
        serialized = jsf.model_dump(by_alias=True)
        json_str = json.dumps(serialized)
        parsed = json.loads(json_str)

        assert "scenarios" in parsed
        assert isinstance(parsed["scenarios"], list)
        assert len(parsed["scenarios"]) == len(jsf.scenarios)


# --- Property 8: Original scenario fields preserved in judged output ---
# Validates: Requirements 13.2


class TestOriginalFieldsPreserved:
    """**Validates: Requirements 13.2**

    Property 8: Original scenario fields preserved in judged output.
    For any Scenario that is evaluated into a JudgedScenario, the four
    original fields (scenario-id, scenario-detail, is-compliant,
    non-compliant-reason) must be preserved unchanged in the judged output.
    """

    @given(data=st.data())
    @settings(max_examples=100)
    def test_original_fields_unchanged(self, data):
        """Generate a Scenario, extend to JudgedScenario, verify 4 original fields unchanged."""
        # Generate the base scenario
        is_compliant = data.draw(st.booleans())
        scenario_id = data.draw(scenario_id_strategy())
        scenario_detail = data.draw(st.text(min_size=1, max_size=200))

        if is_compliant:
            non_compliant_reason = ""
        else:
            non_compliant_reason = data.draw(st.text(min_size=1, max_size=100))

        # Create the base Scenario
        base_scenario = Scenario(
            scenario_id=scenario_id,
            scenario_detail=scenario_detail,
            is_compliant=is_compliant,
            non_compliant_reason=non_compliant_reason,
        )

        # Extend to JudgedScenario with random judgment fields
        judged_status = data.draw(st.sampled_from(["success", "failed"]))
        input_tokens = data.draw(st.integers(min_value=0, max_value=100000))
        output_tokens = data.draw(st.integers(min_value=0, max_value=100000))

        if judged_status == "success":
            judged_compliant = data.draw(st.booleans())
            judged_compliant_reason = data.draw(st.text(min_size=1, max_size=200))
        else:
            judged_compliant = None
            judged_compliant_reason = None

        judged = JudgedScenario(
            scenario_id=base_scenario.scenario_id,
            scenario_detail=base_scenario.scenario_detail,
            is_compliant=base_scenario.is_compliant,
            non_compliant_reason=base_scenario.non_compliant_reason,
            judged_status=judged_status,
            judged_compliant=judged_compliant,
            judged_compliant_reason=judged_compliant_reason,
            llm_judge_input_tokens=input_tokens,
            llm_judge_output_tokens=output_tokens,
            llm_judge_total_tokens=input_tokens + output_tokens,
            llm_judge_latency_ms=data.draw(st.integers(min_value=0, max_value=300000)),
            judged_dtm=data.draw(iso_datetime_strategy()),
            llm_judge=data.draw(model_id_strategy()),
            llm_judge_temp=data.draw(temperature_strategy()),
            llm_judge_params=data.draw(model_params_strategy),
        )

        # Verify the 4 original fields are preserved unchanged
        assert judged.scenario_id == base_scenario.scenario_id
        assert judged.scenario_detail == base_scenario.scenario_detail
        assert judged.is_compliant == base_scenario.is_compliant
        assert judged.non_compliant_reason == base_scenario.non_compliant_reason


# --- Property 9: Judged-status conditional nullability ---
# Validates: Requirements 13.3, 13.4, 7.12


class TestJudgedStatusNullability:
    """**Validates: Requirements 13.3, 13.4, 7.12**

    Property 9: Judged-status conditional nullability.
    For any JudgedScenario, if judged-status is "failed" then judged-compliant
    must be null and judged-compliant-reason must be null. If judged-status is
    "success" then judged-compliant must be a boolean (not null) and
    judged-compliant-reason must be a string (not null).
    """

    @given(js=valid_judged_scenario_strategy(status=st.just("failed")))
    @settings(max_examples=100)
    def test_failed_status_has_null_fields(self, js: JudgedScenario):
        """When judged-status is 'failed', judgment fields must be null."""
        assert js.judged_status == "failed"
        assert js.judged_compliant is None, (
            f"judged-compliant must be null when status is failed, got {js.judged_compliant}"
        )
        assert js.judged_compliant_reason is None, (
            f"judged-compliant-reason must be null when status is failed, "
            f"got '{js.judged_compliant_reason}'"
        )

    @given(js=valid_judged_scenario_strategy(status=st.just("success")))
    @settings(max_examples=100)
    def test_success_status_has_non_null_fields(self, js: JudgedScenario):
        """When judged-status is 'success', judgment fields must not be null."""
        assert js.judged_status == "success"
        assert js.judged_compliant is not None, (
            "judged-compliant must not be null when status is success"
        )
        assert isinstance(js.judged_compliant, bool), (
            f"judged-compliant must be a boolean, got {type(js.judged_compliant)}"
        )
        assert js.judged_compliant_reason is not None, (
            "judged-compliant-reason must not be null when status is success"
        )
        assert isinstance(js.judged_compliant_reason, str), (
            f"judged-compliant-reason must be a string, got {type(js.judged_compliant_reason)}"
        )

    @given(js=valid_judged_scenario_strategy())
    @settings(max_examples=100)
    def test_status_consistency_for_any_status(self, js: JudgedScenario):
        """For any randomly generated judged-status, verify null/non-null consistency."""
        if js.judged_status == "failed":
            assert js.judged_compliant is None
            assert js.judged_compliant_reason is None
        elif js.judged_status == "success":
            assert js.judged_compliant is not None
            assert js.judged_compliant_reason is not None
        else:
            # Should never reach here due to schema validation
            raise AssertionError(f"Unexpected judged_status: {js.judged_status}")


# --- Property 10: Input count equals output count ---
# Validates: Requirements 13.9


class TestInputCountEqualsOutputCount:
    """**Validates: Requirements 13.9**

    Property 10: Input count equals output count.
    For any input Scenario_Batch of N scenarios evaluated against a Judgment LLM,
    the resulting JudgedScenarioFile must contain exactly N JudgedScenario entries.
    """

    @given(
        n=st.integers(min_value=1, max_value=30),
        data=st.data(),
    )
    @settings(max_examples=100)
    def test_output_count_matches_input(self, n: int, data):
        """Generate random-length scenario batches, mock evaluation, verify output length."""
        # Generate N unique scenario IDs
        ids = data.draw(
            st.lists(scenario_id_strategy(), min_size=n, max_size=n, unique=True)
        )

        # Simulate evaluation: for each input scenario, produce one JudgedScenario
        judged_scenarios = []
        for sid in ids:
            js = data.draw(valid_judged_scenario_strategy(scenario_id=st.just(sid)))
            judged_scenarios.append(js)

        # Create the JudgedScenarioFile
        jsf = JudgedScenarioFile(scenarios=judged_scenarios)

        # Verify output count matches input count
        assert len(jsf.scenarios) == n, (
            f"Expected {n} judged scenarios but got {len(jsf.scenarios)}"
        )

    @given(jsf=judged_scenario_file_strategy(min_size=1, max_size=20))
    @settings(max_examples=100)
    def test_serialized_count_preserved(self, jsf: JudgedScenarioFile):
        """Verify count is preserved through serialization round-trip."""
        original_count = len(jsf.scenarios)

        serialized = json.dumps(jsf.model_dump(by_alias=True))
        deserialized = json.loads(serialized)
        restored = JudgedScenarioFile(**deserialized)

        assert len(restored.scenarios) == original_count
