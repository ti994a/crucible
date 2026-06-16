"""Scenario generation handler.

Reads policies from S3, calls Bedrock to generate scenarios,
validates them against the Scenario schema, and writes the resulting
ScenarioBatchFile to S3.
"""

import math
import random
import uuid
from typing import Any

import structlog

from src.bedrock_client import BedrockClient
from src.s3_client import S3Client
from src.schemas import BatchConfiguration, ProjectConfig, Scenario, ScenarioBatchFile


def _select_policies(
    all_policies: list[tuple[str, str]], policies_per_scenario: int
) -> list[tuple[str, str]]:
    """Randomly select a subset of policies for a single scenario.

    Args:
        all_policies: List of (filename, content) tuples for all available policies.
        policies_per_scenario: Number of policies to select.

    Returns:
        Selected subset of policies.
    """
    count = min(policies_per_scenario, len(all_policies))
    return random.sample(all_policies, count)


def _build_policies_text(selected_policies: list[tuple[str, str]]) -> str:
    """Combine selected policies into a single text block for the prompt.

    Args:
        selected_policies: List of (filename, content) tuples.

    Returns:
        Combined policies text with headers.
    """
    parts: list[str] = []
    for filename, content in selected_policies:
        parts.append(f"### {filename}\n\n{content}")
    return "\n\n".join(parts)


def _extract_policy_ids(selected_policies: list[tuple[str, str]]) -> list[str]:
    """Extract policy identifiers from filenames.

    Policy IDs are derived from filenames by removing the .md extension.

    Args:
        selected_policies: List of (filename, content) tuples.

    Returns:
        List of policy identifier strings.
    """
    ids: list[str] = []
    for filename, _ in selected_policies:
        # Remove .md extension to get policy ID
        policy_id = filename.rsplit(".", 1)[0] if "." in filename else filename
        ids.append(policy_id)
    return ids


def _append_policies_referenced(scenario_detail: str, policy_ids: list[str]) -> str:
    """Append Policies_Referenced annotation to scenario detail.

    Args:
        scenario_detail: The original scenario narrative.
        policy_ids: List of policy identifiers referenced.

    Returns:
        Scenario detail with Policies Referenced annotation appended.
    """
    annotation = f" Policies Referenced: {', '.join(policy_ids)}"
    return scenario_detail.rstrip() + annotation


def _compute_compliance_distribution(
    batch_size: int, compliant_ratio: float
) -> list[bool]:
    """Compute the compliance distribution for a batch.

    Distributes compliant/non-compliant scenarios according to the
    specified ratio.

    Args:
        batch_size: Total number of scenarios to generate.
        compliant_ratio: Fraction of scenarios that should be compliant (0.0 to 1.0).

    Returns:
        List of boolean values (True=compliant) in shuffled order.
    """
    num_compliant = round(batch_size * compliant_ratio)
    num_non_compliant = batch_size - num_compliant

    distribution = [True] * num_compliant + [False] * num_non_compliant
    random.shuffle(distribution)
    return distribution


def _generate_scenario_id() -> str:
    """Generate a unique scenario identifier.

    Returns:
        A UUID-based scenario ID string.
    """
    return f"scn-{uuid.uuid4().hex[:12]}"


def run_generation(
    project_slug: str,
    job_id: str,
    batch_id: str,
    s3_bucket: str,
    logger: structlog.stdlib.BoundLogger,
) -> None:
    """Execute a scenario generation job.

    Reads project config and policies from S3, generates scenarios using
    the Bedrock Converse API, validates each against the Scenario schema,
    and writes the resulting batch to S3.

    Args:
        project_slug: The project identifier.
        job_id: Unique job identifier for progress tracking.
        batch_id: The scenario batch identifier.
        s3_bucket: S3 bucket name for all project data.
        logger: Structured logger with jobId bound.
    """
    s3 = S3Client(bucket=s3_bucket, logger=logger)
    bedrock = BedrockClient(logger=logger)

    # Read project configuration
    logger.info("Reading project configuration", projectSlug=project_slug)
    project_data = s3.read_project_config(project_slug)
    project_config = ProjectConfig.model_validate(project_data)

    # Extract generation configuration
    generation_prompt = project_config.generation_prompt
    if not generation_prompt:
        raise ValueError("Project has no generation prompt configured")

    model_config = project_config.model_config_field
    generation_llm = model_config.generation_llm
    model_id = generation_llm.model_id
    inference_params = {
        "temperature": generation_llm.params.temperature,
        "max_tokens": generation_llm.params.max_tokens,
        "top_p": generation_llm.params.top_p,
    }

    # Read batch configuration from project.json or use defaults
    batch_config_data = project_data.get("batchConfigs", {}).get(batch_id, {})
    if batch_config_data:
        batch_config = BatchConfiguration.model_validate(batch_config_data)
    else:
        # Use environment-provided or default batch configuration
        batch_config = BatchConfiguration.model_validate({
            "policiesPerScenario": int(
                project_data.get("defaultPoliciesPerScenario", 2)
            ),
            "scenarioLength": project_data.get("defaultScenarioLength", "medium"),
            "batchSize": int(project_data.get("defaultBatchSize", 10)),
            "compliantRatio": float(project_data.get("defaultCompliantRatio", 0.5)),
            "generationLlm": model_id,
            "generationPrompt": generation_prompt,
        })

    logger.info(
        "Generation configuration loaded",
        modelId=model_id,
        batchSize=batch_config.batch_size,
        policiesPerScenario=batch_config.policies_per_scenario,
        scenarioLength=batch_config.scenario_length,
        compliantRatio=batch_config.compliant_ratio,
    )

    # Read all policy files
    logger.info("Reading policy files", projectSlug=project_slug)
    all_policies = s3.read_policy_files(project_slug)
    if not all_policies:
        raise ValueError(
            f"No policy files found in projects/{project_slug}/policies/"
        )
    logger.info("Loaded policy files", count=len(all_policies))

    # Compute compliance distribution
    compliance_flags = _compute_compliance_distribution(
        batch_config.batch_size, batch_config.compliant_ratio
    )

    # Generate scenarios
    scenarios: list[Scenario] = []
    failed_count = 0

    for i, is_compliant in enumerate(compliance_flags):
        scenario_num = i + 1
        logger.info(
            "Generating scenario",
            scenarioNum=scenario_num,
            totalScenarios=batch_config.batch_size,
            isCompliant=is_compliant,
        )

        # Select policies for this scenario
        selected_policies = _select_policies(
            all_policies, batch_config.policies_per_scenario
        )
        policy_ids = _extract_policy_ids(selected_policies)
        policies_text = _build_policies_text(selected_policies)

        try:
            # Call Bedrock to generate scenario
            raw_scenario = bedrock.generate_scenario(
                model_id=model_id,
                generation_prompt=generation_prompt,
                policies_text=policies_text,
                is_compliant=is_compliant,
                scenario_length=batch_config.scenario_length,
                inference_params=inference_params,
            )

            # Assign unique scenario-id
            scenario_id = _generate_scenario_id()

            # Extract scenario detail and append policies referenced
            scenario_detail = raw_scenario.get("scenario-detail", "")
            if not scenario_detail:
                raise ValueError("Model response missing 'scenario-detail' field")

            scenario_detail = _append_policies_referenced(scenario_detail, policy_ids)

            # Build the scenario data with all required fields
            scenario_data: dict[str, Any] = {
                "scenario-id": scenario_id,
                "scenario-detail": scenario_detail,
                "is-compliant": raw_scenario.get("is-compliant", is_compliant),
                "non-compliant-reason": raw_scenario.get("non-compliant-reason", ""),
            }

            # Validate against schema
            scenario = Scenario.model_validate(scenario_data)
            scenarios.append(scenario)

            logger.info(
                "Scenario generated successfully",
                scenarioId=scenario_id,
                scenarioNum=scenario_num,
                isCompliant=scenario.is_compliant,
                policiesReferenced=policy_ids,
            )

        except Exception as e:
            failed_count += 1
            logger.warning(
                "Failed to generate valid scenario",
                scenarioNum=scenario_num,
                error=str(e),
                policyIds=policy_ids,
                isCompliant=is_compliant,
            )
            # Continue generating remaining scenarios (Requirement 3.6)
            continue

    logger.info(
        "Scenario generation complete",
        totalGenerated=len(scenarios),
        totalFailed=failed_count,
        batchSize=batch_config.batch_size,
    )

    # Build and validate the batch file
    batch_file = ScenarioBatchFile(scenarios=scenarios)

    # Serialize using aliases for JSON field names
    batch_data = batch_file.model_dump(by_alias=True)

    # Write scenario batch to S3
    s3.write_scenario_batch(project_slug, batch_id, batch_data)

    # Update project.json with batch configuration
    logger.info("Updating project.json with batch configuration", batchId=batch_id)
    project_data_updated = s3.read_project_config(project_slug)
    if "batchConfigs" not in project_data_updated:
        project_data_updated["batchConfigs"] = {}

    project_data_updated["batchConfigs"][batch_id] = batch_config.model_dump(
        by_alias=True
    )
    s3.write_project_config(project_slug, project_data_updated)

    logger.info(
        "Generation job completed",
        batchId=batch_id,
        scenariosWritten=len(scenarios),
        scenariosFailed=failed_count,
    )
