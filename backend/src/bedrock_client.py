"""Bedrock client wrapper for Crucible backend.

Provides typed operations for calling the Bedrock Converse API
for scenario generation and evaluation.
"""

import json
from typing import Any

import boto3
import structlog


class BedrockClient:
    """Wrapper around boto3 Bedrock Runtime client for Converse API calls."""

    def __init__(self, logger: structlog.stdlib.BoundLogger) -> None:
        self._client = boto3.client("bedrock-runtime")
        self._logger = logger

    def generate_scenario(
        self,
        model_id: str,
        generation_prompt: str,
        policies_text: str,
        is_compliant: bool,
        scenario_length: str,
        inference_params: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Call Bedrock Converse API to generate a single scenario.

        The prompt instructs the LLM to produce a JSON object conforming
        to the Scenario_Schema (without scenario-id, which is assigned later).

        Args:
            model_id: The Bedrock model identifier.
            generation_prompt: The user-authored generation prompt template.
            policies_text: Combined text of selected policies for this scenario.
            is_compliant: Whether to generate a compliant or non-compliant scenario.
            scenario_length: The desired scenario length (short/medium/long).
            inference_params: Optional inference parameters (temperature, maxTokens, topP).

        Returns:
            Parsed JSON response containing scenario fields.

        Raises:
            ValueError: If the model response cannot be parsed as valid JSON.
            Exception: If the Bedrock API call fails.
        """
        compliance_instruction = (
            "Generate a COMPLIANT scenario (is-compliant: true, non-compliant-reason: empty string)."
            if is_compliant
            else "Generate a NON-COMPLIANT scenario (is-compliant: false, non-compliant-reason: must explain the specific violation)."
        )

        user_message = (
            f"{generation_prompt}\n\n"
            f"## Policies\n\n{policies_text}\n\n"
            f"## Instructions\n\n"
            f"Scenario length: {scenario_length}\n"
            f"{compliance_instruction}\n\n"
            f"Respond with ONLY a JSON object containing these fields:\n"
            f'- "scenario-detail": string (the narrative scenario)\n'
            f'- "is-compliant": boolean\n'
            f'- "non-compliant-reason": string (empty string if compliant)\n'
        )

        # Build inference configuration
        inference_config: dict[str, Any] = {}
        if inference_params:
            if inference_params.get("temperature") is not None:
                inference_config["temperature"] = inference_params["temperature"]
            if inference_params.get("max_tokens") is not None:
                inference_config["maxTokens"] = inference_params["max_tokens"]
            elif inference_params.get("maxTokens") is not None:
                inference_config["maxTokens"] = inference_params["maxTokens"]
            if inference_params.get("top_p") is not None:
                inference_config["topP"] = inference_params["top_p"]
            elif inference_params.get("topP") is not None:
                inference_config["topP"] = inference_params["topP"]

        # Default max tokens if not provided
        if "maxTokens" not in inference_config:
            inference_config["maxTokens"] = 4096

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

        self._logger.debug(
            "Calling Bedrock Converse API for generation",
            modelId=model_id,
            isCompliant=is_compliant,
            scenarioLength=scenario_length,
        )

        response = self._client.converse(**converse_params)

        # Extract text from response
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

        # Parse JSON from response - handle cases where model wraps in markdown
        text = response_text.strip()
        if text.startswith("```json"):
            text = text[7:]
        if text.startswith("```"):
            text = text[3:]
        if text.endswith("```"):
            text = text[:-3]
        text = text.strip()

        try:
            parsed = json.loads(text)
        except json.JSONDecodeError as e:
            raise ValueError(
                f"Failed to parse Bedrock response as JSON: {e}\nResponse: {text[:500]}"
            )

        return parsed
