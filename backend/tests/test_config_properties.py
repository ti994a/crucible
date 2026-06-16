"""Property-based tests for ProjectConfig serialization round-trip using Hypothesis.

Tests validate that ProjectConfig objects with per-model inference parameters
survive JSON serialization and deserialization with all parameters preserved independently.
"""

import json

from hypothesis import given, settings
from hypothesis import strategies as st

from src.schemas import (
    GenerationLlmConfig,
    InferenceParams,
    JudgmentLlmConfig,
    ModelConfig,
    ProjectConfig,
)


# --- Strategies ---

non_empty_text = st.text(min_size=1, max_size=100).filter(lambda s: s.strip() != "")
model_id_st = st.text(min_size=1, max_size=80).filter(lambda s: s.strip() != "")
slug_st = st.from_regex(r"[a-z][a-z0-9\-]{0,30}", fullmatch=True)
iso_datetime_st = st.from_regex(
    r"20[0-9]{2}-[01][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z",
    fullmatch=True,
)

# Inference params with realistic ranges
temperature_st = st.one_of(st.none(), st.floats(min_value=0.0, max_value=2.0, allow_nan=False))
max_tokens_st = st.one_of(st.none(), st.integers(min_value=1, max_value=100000))
top_p_st = st.one_of(st.none(), st.floats(min_value=0.0, max_value=1.0, allow_nan=False))


# Model-specific params: simple dicts with string keys and JSON-safe values
json_value_st = st.one_of(
    st.booleans(),
    st.integers(min_value=-1000, max_value=1000),
    st.floats(min_value=-1000.0, max_value=1000.0, allow_nan=False, allow_infinity=False),
    st.text(min_size=0, max_size=50),
)

model_specific_params_st = st.dictionaries(
    keys=st.text(min_size=1, max_size=30).filter(lambda s: s.strip() != ""),
    values=json_value_st,
    min_size=0,
    max_size=5,
)


@st.composite
def generation_llm_config_st(draw):
    """Generate arbitrary GenerationLlmConfig."""
    return GenerationLlmConfig(
        model_id=draw(model_id_st),
        params=InferenceParams(
            temperature=draw(temperature_st),
            max_tokens=draw(max_tokens_st),
            top_p=draw(top_p_st),
        ),
    )


@st.composite
def judgment_llm_config_st(draw):
    """Generate arbitrary JudgmentLlmConfig with unique params per model."""
    return JudgmentLlmConfig(
        model_id=draw(model_id_st),
        inference_params=InferenceParams(
            temperature=draw(temperature_st),
            max_tokens=draw(max_tokens_st),
            top_p=draw(top_p_st),
        ),
        model_specific_params=draw(model_specific_params_st),
    )


@st.composite
def model_config_st(draw):
    """Generate arbitrary ModelConfig with N judgment LLMs."""
    return ModelConfig(
        generation_llm=draw(generation_llm_config_st()),
        judgment_llms=draw(st.lists(judgment_llm_config_st(), min_size=1, max_size=5)),
    )


@st.composite
def project_config_st(draw):
    """Generate arbitrary ProjectConfig objects."""
    return ProjectConfig(
        name=draw(non_empty_text),
        slug=draw(slug_st),
        description=draw(non_empty_text),
        created_at=draw(iso_datetime_st),
        generation_prompt=draw(non_empty_text),
        judgment_prompt=draw(non_empty_text),
        model_config_field=draw(model_config_st()),
        batch_configs={},
    )


# --- Property 6: ProjectConfig serialization round-trip ---
# Validates: Requirements 6.5, 6.6, 10.2


class TestProjectConfigRoundTrip:
    """**Validates: Requirements 6.5, 6.6, 10.2**

    Property 6: ProjectConfig serialization round-trip
    For any valid ProjectConfig object (including per-model inference params with
    temperature, maxTokens, and topP for each Judgment LLM, plus model-specific params),
    serializing to JSON and deserializing back should produce an equivalent object
    with each model's individual parameters preserved independently.
    """

    @given(config=project_config_st())
    @settings(max_examples=100)
    def test_project_config_round_trip(self, config: ProjectConfig):
        """Serialize ProjectConfig to JSON and deserialize back, verify equivalence."""
        # Serialize using aliases for JSON-compatible output
        serialized = json.dumps(config.model_dump(by_alias=True))

        # Deserialize back
        deserialized_data = json.loads(serialized)
        restored = ProjectConfig(**deserialized_data)

        # Verify top-level fields match
        assert restored.name == config.name
        assert restored.slug == config.slug
        assert restored.description == config.description
        assert restored.created_at == config.created_at
        assert restored.generation_prompt == config.generation_prompt
        assert restored.judgment_prompt == config.judgment_prompt

        # Verify generation LLM config preserved
        assert restored.model_config_field.generation_llm.model_id == config.model_config_field.generation_llm.model_id
        assert restored.model_config_field.generation_llm.params.temperature == config.model_config_field.generation_llm.params.temperature
        assert restored.model_config_field.generation_llm.params.max_tokens == config.model_config_field.generation_llm.params.max_tokens
        assert restored.model_config_field.generation_llm.params.top_p == config.model_config_field.generation_llm.params.top_p

        # Verify each judgment LLM's parameters are preserved independently
        assert len(restored.model_config_field.judgment_llms) == len(config.model_config_field.judgment_llms)

        for original, roundtripped in zip(
            config.model_config_field.judgment_llms,
            restored.model_config_field.judgment_llms,
        ):
            assert roundtripped.model_id == original.model_id
            assert roundtripped.inference_params.temperature == original.inference_params.temperature
            assert roundtripped.inference_params.max_tokens == original.inference_params.max_tokens
            assert roundtripped.inference_params.top_p == original.inference_params.top_p
            assert roundtripped.model_specific_params == original.model_specific_params

    @given(config=project_config_st())
    @settings(max_examples=50)
    def test_per_model_params_independent(self, config: ProjectConfig):
        """Verify that per-model parameters are stored independently (not shared)."""
        serialized = json.dumps(config.model_dump(by_alias=True))
        deserialized_data = json.loads(serialized)

        # Verify the JSON structure uses per-model fields
        model_config_json = deserialized_data["modelConfig"]
        judgment_llms_json = model_config_json["judgmentLlms"]

        # Each judgment LLM in JSON should have its own inferenceParams and modelSpecificParams
        for i, llm_json in enumerate(judgment_llms_json):
            assert "inferenceParams" in llm_json, f"Judgment LLM {i} missing inferenceParams"
            assert "modelSpecificParams" in llm_json, f"Judgment LLM {i} missing modelSpecificParams"

            # Verify the params match the original config's params for this specific model
            original_llm = config.model_config_field.judgment_llms[i]
            params_json = llm_json["inferenceParams"]
            assert params_json.get("temperature") == original_llm.inference_params.temperature
            assert params_json.get("max_tokens") == original_llm.inference_params.max_tokens
            assert params_json.get("top_p") == original_llm.inference_params.top_p
            assert llm_json["modelSpecificParams"] == original_llm.model_specific_params
