"""Pydantic schemas for Crucible evaluation platform.

Defines data models for scenarios, batch files, project configuration,
and related structures used by the Fargate backend.
"""

from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator


class Scenario(BaseModel):
    """A single evaluation scenario with ground truth labels.

    Validates ground truth label consistency:
    - Compliant scenarios must have an empty non-compliant-reason
    - Non-compliant scenarios must have a non-empty non-compliant-reason
    """

    model_config = ConfigDict(populate_by_name=True)

    scenario_id: str = Field(alias="scenario-id")
    scenario_detail: str = Field(alias="scenario-detail")
    is_compliant: bool = Field(alias="is-compliant")
    non_compliant_reason: str = Field(alias="non-compliant-reason")

    @model_validator(mode="after")
    def check_reason_consistency(self):
        if self.is_compliant and self.non_compliant_reason != "":
            raise ValueError("Compliant scenario must have empty non-compliant-reason")
        if not self.is_compliant and self.non_compliant_reason == "":
            raise ValueError("Non-compliant scenario must have non-empty reason")
        return self


class ScenarioBatchFile(BaseModel):
    """Wrapper for a batch of scenarios: {"scenarios": [...]}"""

    model_config = ConfigDict(populate_by_name=True)

    scenarios: list[Scenario]


class JudgedScenario(Scenario):
    """A scenario extended with judgment metadata from an LLM evaluation.

    Validates:
    - Status consistency: failed → null judgment fields, success → non-null fields
    - Token sum invariant: total tokens = input tokens + output tokens
    """

    judged_status: str = Field(alias="judged-status")
    judged_compliant: Optional[bool] = Field(alias="judged-compliant")
    judged_compliant_reason: Optional[str] = Field(alias="judged-compliant-reason")
    llm_judge_input_tokens: int = Field(alias="llm-judge-input-tokens")
    llm_judge_output_tokens: int = Field(alias="llm-judge-output-tokens")
    llm_judge_total_tokens: int = Field(alias="llm-judge-total-tokens")
    llm_judge_latency_ms: int = Field(alias="llm-judge-latency-ms")
    judged_dtm: str = Field(alias="judged-dtm")
    llm_judge: str = Field(alias="llm-judge")
    llm_judge_temp: float = Field(alias="llm-judge-temp")
    llm_judge_params: dict = Field(default_factory=dict, alias="llm-judge-params")

    @model_validator(mode="after")
    def check_status_consistency(self):
        if self.judged_status == "failed":
            if self.judged_compliant is not None:
                raise ValueError(
                    "judged-compliant must be null when judged-status is 'failed'"
                )
            if self.judged_compliant_reason is not None:
                raise ValueError(
                    "judged-compliant-reason must be null when judged-status is 'failed'"
                )
        elif self.judged_status == "success":
            if self.judged_compliant is None:
                raise ValueError(
                    "judged-compliant must not be null when judged-status is 'success'"
                )
            if self.judged_compliant_reason is None:
                raise ValueError(
                    "judged-compliant-reason must not be null when judged-status is 'success'"
                )
        else:
            raise ValueError(
                f"judged-status must be 'success' or 'failed', got '{self.judged_status}'"
            )
        return self

    @model_validator(mode="after")
    def check_token_sum(self):
        if self.llm_judge_total_tokens != (
            self.llm_judge_input_tokens + self.llm_judge_output_tokens
        ):
            raise ValueError(
                "llm-judge-total-tokens must equal input + output tokens"
            )
        return self


class JudgedScenarioFile(BaseModel):
    """Wrapper for judged scenarios: {"scenarios": [...]}"""

    model_config = ConfigDict(populate_by_name=True)

    scenarios: list[JudgedScenario]


class BatchConfiguration(BaseModel):
    """User-specified parameters controlling scenario generation for a batch."""

    model_config = ConfigDict(populate_by_name=True)

    policies_per_scenario: int = Field(alias="policiesPerScenario")
    scenario_length: str = Field(alias="scenarioLength")
    batch_size: int = Field(alias="batchSize")
    compliant_ratio: float = Field(alias="compliantRatio")
    generation_llm: str = Field(alias="generationLlm")
    generation_prompt: str = Field(alias="generationPrompt")


class InferenceParams(BaseModel):
    """Standard inference parameters applicable to all models."""

    model_config = ConfigDict(populate_by_name=True)

    temperature: Optional[float] = None
    max_tokens: Optional[int] = None
    top_p: Optional[float] = None


class GenerationLlmConfig(BaseModel):
    """Configuration for the LLM used in scenario generation."""

    model_config = ConfigDict(populate_by_name=True)

    model_id: str = Field(alias="modelId")
    params: InferenceParams


class JudgmentLlmConfig(BaseModel):
    """Configuration for a single judgment LLM including model-specific params."""

    model_config = ConfigDict(populate_by_name=True)

    model_id: str = Field(alias="modelId")
    inference_params: InferenceParams = Field(alias="inferenceParams")
    model_specific_params: dict = Field(default_factory=dict, alias="modelSpecificParams")


class ModelConfig(BaseModel):
    """Combined model configuration for generation and judgment LLMs."""

    model_config = ConfigDict(populate_by_name=True)

    generation_llm: GenerationLlmConfig = Field(alias="generationLlm")
    judgment_llms: list[JudgmentLlmConfig] = Field(alias="judgmentLlms")


class ProjectConfig(BaseModel):
    """Full project configuration stored as project.json in S3."""

    model_config = ConfigDict(populate_by_name=True)

    name: str
    slug: str
    description: str
    created_at: str = Field(alias="createdAt")
    generation_prompt: str = Field(alias="generationPrompt")
    judgment_prompt: str = Field(alias="judgmentPrompt")
    model_config_field: ModelConfig = Field(alias="modelConfig")
    batch_configs: dict = Field(default_factory=dict, alias="batchConfigs")
