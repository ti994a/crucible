"""Evaluation execution handler.

Reads scenario batches from S3, evaluates each scenario against
configured Judgment LLMs via Bedrock Converse API, and writes
JudgedScenarioFiles to S3.

Evaluation_Jobs run in parallel across models (asyncio.gather).
Within each model, scenarios execute concurrently up to a configurable
per-model concurrency limit (asyncio.Semaphore).

Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.13, 5.5, 5.6, 6.5, 6.6,
              6.9, 6.10, 6.11, 6.12, 7.9, 7.10
"""

import asyncio
import json
import time
from datetime import datetime, timezone
from typing import Any

import aioboto3
import structlog

from src.filename import generate_judged_s3_key
from src.progress import ModelProgress, track_progress
from src.retry import (
    NonRetryableError,
    RetryableError,
    build_failed_judgment_fields,
    retry_with_backoff,
)
from src.s3_client import S3Client
from src.schemas import (
    JudgedScenario,
    JudgedScenarioFile,
    JudgmentLlmConfig,
    ProjectConfig,
    Scenario,
    ScenarioBatchFile,
)

# Default concurrency limit per model if not configured
DEFAULT_CONCURRENCY_LIMIT = 5


def run_evaluation(
    project_slug: str,
    job_id: str,
    batch_id: str,
    s3_bucket: str,
    logger: structlog.stdlib.BoundLogger,
) -> None:
    """Execute a scenario evaluation job.

    Reads project config and scenario batch from S3, evaluates each
    scenario against all configured Judgment LLMs in parallel, and writes
    one JudgedScenarioFile per model to S3.

    Args:
        project_slug: The project identifier.
        job_id: Unique job identifier for progress tracking.
        batch_id: The scenario batch identifier.
        s3_bucket: S3 bucket name for all project data.
        logger: Structured logger with jobId bound.
    """
    asyncio.run(
        _run_evaluation_async(project_slug, job_id, batch_id, s3_bucket, logger)
    )


async def _run_evaluation_async(
    project_slug: str,
    job_id: str,
    batch_id: str,
    s3_bucket: str,
    logger: structlog.stdlib.BoundLogger,
) -> None:
    """Async implementation of the evaluation pipeline."""
    s3 = S3Client(bucket=s3_bucket, logger=logger)

    # Read project configuration
    logger.info("Reading project configuration", projectSlug=project_slug)
    project_data = s3.read_project_config(project_slug)
    project_config = ProjectConfig.model_validate(project_data)

    # Extract judgment prompt
    judgment_prompt = project_config.judgment_prompt
    if not judgment_prompt:
        raise ValueError("Project has no judgment prompt configured")

    # Extract judgment LLM configurations
    model_config = project_config.model_config_field
    judgment_llms = model_config.judgment_llms
    if not judgment_llms:
        raise ValueError("No Judgment LLMs configured in model configuration")

    logger.info(
        "Evaluation configuration loaded",
        judgmentLlms=[llm.model_id for llm in judgment_llms],
        batchId=batch_id,
    )

    # Read and validate scenario batch from S3
    logger.info("Reading scenario batch", batchId=batch_id)
    batch_key = f"projects/{project_slug}/scenario-batches/{batch_id}.json"
    batch_data = s3.read_json(batch_key)

    # Validate against Scenario schema (Requirement 5.5, 5.6)
    try:
        batch_file = ScenarioBatchFile.model_validate(batch_data)
    except Exception as e:
        raise ValueError(
            f"Scenario batch does not conform to Scenario_Schema: {e}"
        ) from e

    scenarios = batch_file.scenarios
    total_scenarios = len(scenarios)

    logger.info(
        "Scenario batch validated",
        totalScenarios=total_scenarios,
        batchId=batch_id,
    )

    # Run evaluation with progress tracking (Requirement 7.9, 7.10)
    async with track_progress(
        job_id=job_id,
        job_type="evaluate",
        project_slug=project_slug,
        s3_bucket=s3_bucket,
        logger=logger,
    ) as tracker:
        # Set total scenarios (across all models)
        tracker.total_scenarios = total_scenarios * len(judgment_llms)

        # Initialize per-model progress tracking
        tracker.models = [
            ModelProgress(model_id=llm.model_id, total=total_scenarios)
            for llm in judgment_llms
        ]

        # Run all models in parallel (Requirement 7.6)
        model_tasks = [
            _evaluate_model(
                llm_config=llm,
                scenarios=scenarios,
                judgment_prompt=judgment_prompt,
                project_slug=project_slug,
                batch_id=batch_id,
                s3_bucket=s3_bucket,
                tracker=tracker,
                model_index=i,
                logger=logger,
            )
            for i, llm in enumerate(judgment_llms)
        ]

        await asyncio.gather(*model_tasks)

    logger.info(
        "Evaluation job completed",
        batchId=batch_id,
        totalModels=len(judgment_llms),
    )


async def _evaluate_model(
    llm_config: JudgmentLlmConfig,
    scenarios: list[Scenario],
    judgment_prompt: str,
    project_slug: str,
    batch_id: str,
    s3_bucket: str,
    tracker: Any,
    model_index: int,
    logger: structlog.stdlib.BoundLogger,
) -> None:
    """Evaluate all scenarios against a single Judgment LLM.

    Runs scenarios concurrently within a semaphore-bounded concurrency limit.

    Args:
        llm_config: The judgment LLM configuration.
        scenarios: List of validated Scenario objects.
        judgment_prompt: The judgment prompt template.
        project_slug: The project identifier.
        batch_id: The scenario batch identifier.
        s3_bucket: S3 bucket name.
        tracker: ProgressTracker instance for status updates.
        model_index: Index into tracker.models for this model's progress.
        logger: Structured logger.
    """
    model_id = llm_config.model_id
    inference_params = llm_config.inference_params
    model_specific_params = llm_config.model_specific_params

    temperature = inference_params.temperature if inference_params.temperature is not None else 0.0
    max_tokens = inference_params.max_tokens
    top_p = inference_params.top_p

    model_logger = logger.bind(modelId=model_id)
    model_logger.info(
        "Starting model evaluation",
        totalScenarios=len(scenarios),
        temperature=temperature,
        modelSpecificParams=model_specific_params,
    )

    # Concurrency limit per model (Requirement 7.13)
    semaphore = asyncio.Semaphore(DEFAULT_CONCURRENCY_LIMIT)

    # Evaluate all scenarios concurrently with semaphore
    judged_scenarios: list[JudgedScenario] = []

    async def evaluate_with_semaphore(scenario: Scenario) -> JudgedScenario:
        async with semaphore:
            return await _evaluate_single_scenario(
                scenario=scenario,
                model_id=model_id,
                judgment_prompt=judgment_prompt,
                temperature=temperature,
                max_tokens=max_tokens,
                top_p=top_p,
                model_specific_params=model_specific_params,
                tracker=tracker,
                model_index=model_index,
                logger=model_logger,
            )

    tasks = [evaluate_with_semaphore(scenario) for scenario in scenarios]
    results = await asyncio.gather(*tasks)
    judged_scenarios = list(results)

    # Write JudgedScenarioFile to S3 (Requirement 7.7)
    judged_file = JudgedScenarioFile(scenarios=judged_scenarios)
    output_data = judged_file.model_dump(by_alias=True)

    output_key = generate_judged_s3_key(
        project_slug=project_slug,
        batch_id=batch_id,
        model_id=model_id,
        temperature=temperature,
        model_specific_params=model_specific_params,
    )

    s3_client = S3Client(bucket=s3_bucket, logger=model_logger)
    s3_client.write_json(output_key, output_data)

    model_logger.info(
        "Model evaluation completed",
        outputKey=output_key,
        totalJudged=len(judged_scenarios),
        successCount=sum(1 for j in judged_scenarios if j.judged_status == "success"),
        failedCount=sum(1 for j in judged_scenarios if j.judged_status == "failed"),
    )


async def _evaluate_single_scenario(
    scenario: Scenario,
    model_id: str,
    judgment_prompt: str,
    temperature: float,
    max_tokens: int | None,
    top_p: float | None,
    model_specific_params: dict,
    tracker: Any,
    model_index: int,
    logger: structlog.stdlib.BoundLogger,
) -> JudgedScenario:
    """Evaluate a single scenario against one Judgment LLM.

    Calls Bedrock Converse API with retry logic and records the result
    as a JudgedScenario.

    Args:
        scenario: The scenario to evaluate.
        model_id: Bedrock model identifier.
        judgment_prompt: The judgment prompt template.
        temperature: Temperature for inference.
        max_tokens: Max tokens for inference (optional).
        top_p: Top-p for inference (optional).
        model_specific_params: Model-specific parameters.
        tracker: ProgressTracker for status updates.
        model_index: Index into tracker.models.
        logger: Structured logger.

    Returns:
        A JudgedScenario with judgment results or failure indication.
    """
    scenario_id = scenario.scenario_id
    start_time = time.monotonic()

    try:
        # Call Bedrock with retry logic (Requirement 7.11)
        response = await retry_with_backoff(
            _invoke_bedrock_converse,
            model_id=model_id,
            judgment_prompt=judgment_prompt,
            scenario=scenario,
            temperature=temperature,
            max_tokens=max_tokens,
            top_p=top_p,
            model_specific_params=model_specific_params,
            logger=logger,
            scenario_id=scenario_id,
        )

        latency_ms = int((time.monotonic() - start_time) * 1000)

        # Parse the judgment response
        judged_compliant, judged_reason = _parse_judgment_response(response["text"])

        # Extract token usage
        usage = response.get("usage", {})
        input_tokens = usage.get("inputTokens", 0)
        output_tokens = usage.get("outputTokens", 0)
        total_tokens = input_tokens + output_tokens

        # Build judged scenario data
        judged_data = {
            "scenario-id": scenario.scenario_id,
            "scenario-detail": scenario.scenario_detail,
            "is-compliant": scenario.is_compliant,
            "non-compliant-reason": scenario.non_compliant_reason,
            "judged-status": "success",
            "judged-compliant": judged_compliant,
            "judged-compliant-reason": judged_reason,
            "llm-judge-input-tokens": input_tokens,
            "llm-judge-output-tokens": output_tokens,
            "llm-judge-total-tokens": total_tokens,
            "llm-judge-latency-ms": latency_ms,
            "judged-dtm": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
            "llm-judge": model_id,
            "llm-judge-temp": temperature,
            "llm-judge-params": model_specific_params,
        }

        judged_scenario = JudgedScenario.model_validate(judged_data)

        # Update progress
        tracker.increment_completed()
        tracker.models[model_index].completed += 1

        logger.debug(
            "Scenario judged successfully",
            scenarioId=scenario_id,
            judgedCompliant=judged_compliant,
            inputTokens=input_tokens,
            outputTokens=output_tokens,
            latencyMs=latency_ms,
        )

        return judged_scenario

    except (RetryableError, NonRetryableError) as e:
        # All retries exhausted or non-retryable error (Requirement 7.12)
        latency_ms = int((time.monotonic() - start_time) * 1000)

        logger.warning(
            "Scenario evaluation failed",
            scenarioId=scenario_id,
            error=str(e),
            latencyMs=latency_ms,
        )

        failed_fields = build_failed_judgment_fields()

        judged_data = {
            "scenario-id": scenario.scenario_id,
            "scenario-detail": scenario.scenario_detail,
            "is-compliant": scenario.is_compliant,
            "non-compliant-reason": scenario.non_compliant_reason,
            "judged-status": failed_fields["judged-status"],
            "judged-compliant": failed_fields["judged-compliant"],
            "judged-compliant-reason": failed_fields["judged-compliant-reason"],
            "llm-judge-input-tokens": 0,
            "llm-judge-output-tokens": 0,
            "llm-judge-total-tokens": 0,
            "llm-judge-latency-ms": latency_ms,
            "judged-dtm": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
            "llm-judge": model_id,
            "llm-judge-temp": temperature,
            "llm-judge-params": model_specific_params,
        }

        judged_scenario = JudgedScenario.model_validate(judged_data)

        # Update progress
        tracker.increment_failed()
        tracker.models[model_index].failed += 1

        return judged_scenario

    except Exception as e:
        # Unexpected error — treat as failure, record and continue
        latency_ms = int((time.monotonic() - start_time) * 1000)

        logger.error(
            "Unexpected error evaluating scenario",
            scenarioId=scenario_id,
            error=str(e),
            errorType=type(e).__name__,
            latencyMs=latency_ms,
        )

        judged_data = {
            "scenario-id": scenario.scenario_id,
            "scenario-detail": scenario.scenario_detail,
            "is-compliant": scenario.is_compliant,
            "non-compliant-reason": scenario.non_compliant_reason,
            "judged-status": "failed",
            "judged-compliant": None,
            "judged-compliant-reason": None,
            "llm-judge-input-tokens": 0,
            "llm-judge-output-tokens": 0,
            "llm-judge-total-tokens": 0,
            "llm-judge-latency-ms": latency_ms,
            "judged-dtm": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
            "llm-judge": model_id,
            "llm-judge-temp": temperature,
            "llm-judge-params": model_specific_params,
        }

        judged_scenario = JudgedScenario.model_validate(judged_data)

        # Update progress
        tracker.increment_failed()
        tracker.models[model_index].failed += 1

        return judged_scenario


async def _invoke_bedrock_converse(
    model_id: str,
    judgment_prompt: str,
    scenario: Scenario,
    temperature: float,
    max_tokens: int | None,
    top_p: float | None,
    model_specific_params: dict,
    logger: structlog.stdlib.BoundLogger,
    scenario_id: str | None = None,
) -> dict[str, Any]:
    """Invoke the Bedrock Converse API for a single scenario judgment.

    Constructs the prompt from the judgment template and scenario, calls
    the async Bedrock Converse API, and returns the parsed response.

    Args:
        model_id: Bedrock model identifier.
        judgment_prompt: The judgment prompt template.
        scenario: The scenario to evaluate.
        temperature: Temperature for inference.
        max_tokens: Max tokens for inference.
        top_p: Top-p for inference.
        model_specific_params: Model-specific params dict.
        logger: Structured logger.
        scenario_id: For log correlation.

    Returns:
        Dict with "text" (response text) and "usage" (token usage dict).
    """
    # Build the user message combining judgment prompt and scenario
    user_message = (
        f"{judgment_prompt}\n\n"
        f"## Scenario\n\n"
        f"**Scenario ID:** {scenario.scenario_id}\n\n"
        f"{scenario.scenario_detail}\n\n"
        f"## Instructions\n\n"
        f"Evaluate this scenario and respond with a JSON object containing:\n"
        f'- "judged-compliant": boolean (true if the scenario is compliant, false otherwise)\n'
        f'- "judged-compliant-reason": string (explanation for your judgment)\n'
    )

    # Build inference configuration
    inference_config: dict[str, Any] = {}
    if temperature is not None:
        inference_config["temperature"] = temperature
    if max_tokens is not None:
        inference_config["maxTokens"] = max_tokens
    else:
        inference_config["maxTokens"] = 4096
    if top_p is not None:
        inference_config["topP"] = top_p

    converse_params: dict[str, Any] = {
        "modelId": model_id,
        "messages": [
            {
                "role": "user",
                "content": [{"text": user_message}],
            }
        ],
        "inferenceConfig": inference_config,
    }

    # Add model-specific params if applicable (e.g., additionalModelRequestFields)
    if model_specific_params:
        converse_params["additionalModelRequestFields"] = model_specific_params

    # Call Bedrock Converse API asynchronously
    session = aioboto3.Session()
    async with session.client("bedrock-runtime") as bedrock_client:
        response = await bedrock_client.converse(**converse_params)

    # Extract response text
    output_message = response.get("output", {}).get("message", {})
    content_blocks = output_message.get("content", [])

    if not content_blocks:
        raise ValueError("Empty response from Bedrock Converse API")

    response_text = ""
    for block in content_blocks:
        if "text" in block:
            response_text += block["text"]

    if not response_text.strip():
        raise ValueError("No text content in Bedrock response")

    # Extract token usage from response
    usage = response.get("usage", {})

    return {
        "text": response_text.strip(),
        "usage": usage,
    }


def _parse_judgment_response(response_text: str) -> tuple[bool, str]:
    """Parse the LLM judgment response to extract compliance fields.

    Attempts to parse JSON from the response. Falls back to heuristic
    parsing if JSON extraction fails.

    Args:
        response_text: Raw text response from the LLM.

    Returns:
        Tuple of (judged_compliant: bool, judged_reason: str).

    Raises:
        ValueError: If the response cannot be parsed.
    """
    text = response_text.strip()

    # Handle markdown code block wrapping
    if text.startswith("```json"):
        text = text[7:]
    if text.startswith("```"):
        text = text[3:]
    if text.endswith("```"):
        text = text[:-3]
    text = text.strip()

    try:
        parsed = json.loads(text)
        judged_compliant = bool(parsed.get("judged-compliant", False))
        judged_reason = str(parsed.get("judged-compliant-reason", ""))
        return judged_compliant, judged_reason
    except (json.JSONDecodeError, AttributeError):
        pass

    # Fallback: try to find JSON object within the text
    start_idx = text.find("{")
    end_idx = text.rfind("}")
    if start_idx != -1 and end_idx != -1 and end_idx > start_idx:
        try:
            json_str = text[start_idx : end_idx + 1]
            parsed = json.loads(json_str)
            judged_compliant = bool(parsed.get("judged-compliant", False))
            judged_reason = str(parsed.get("judged-compliant-reason", ""))
            return judged_compliant, judged_reason
        except (json.JSONDecodeError, AttributeError):
            pass

    raise ValueError(
        f"Unable to parse judgment response as JSON: {response_text[:200]}"
    )
