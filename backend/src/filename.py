"""Deterministic output filename generation for judged scenario files.

Generates filenames in the format:
    <batch-id>__<model-id>__<temp>__<params-hash>.json

The params-hash is a stable hash of sorted model-specific params,
ensuring that the same inputs always produce the same filename.
"""

import hashlib
import json


def compute_params_hash(model_specific_params: dict) -> str:
    """Compute a stable hash of model-specific parameters.

    Serializes the params dict with sorted keys to ensure deterministic
    output regardless of insertion order. An empty dict produces a
    consistent hash.

    Args:
        model_specific_params: Dictionary of model-specific parameters.

    Returns:
        First 8 characters of the SHA-256 hex digest.
    """
    serialized = json.dumps(model_specific_params, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(serialized.encode("utf-8")).hexdigest()[:8]


def format_temperature(temperature: float) -> str:
    """Format temperature for use in filenames.

    Ensures consistent string representation of floating point values.
    Examples: 0.0 → "0.0", 0.7 → "0.7", 1.0 → "1.0"

    Args:
        temperature: The temperature value.

    Returns:
        String representation with at least one decimal place.
    """
    # Use repr-like formatting that avoids floating point weirdness,
    # then ensure at least one decimal place
    formatted = f"{temperature:.10g}"
    if "." not in formatted:
        formatted += ".0"
    return formatted


def generate_judged_filename(
    batch_id: str,
    model_id: str,
    temperature: float,
    model_specific_params: dict,
) -> str:
    """Generate a deterministic filename for a judged scenario file.

    Format: <batch-id>__<model-id>__<temp>__<params-hash>.json

    The filename is deterministic: same inputs always produce the same
    filename, different inputs produce different filenames.

    Args:
        batch_id: The scenario batch identifier.
        model_id: The Bedrock model identifier.
        temperature: The temperature parameter used for inference.
        model_specific_params: Dictionary of model-specific parameters
            (e.g., {"deepReasoning": true}). Empty dict for defaults.

    Returns:
        The generated filename string (without path prefix).
    """
    temp_str = format_temperature(temperature)
    params_hash = compute_params_hash(model_specific_params)
    return f"{batch_id}__{model_id}__{temp_str}__{params_hash}.json"


def generate_judged_s3_key(
    project_slug: str,
    batch_id: str,
    model_id: str,
    temperature: float,
    model_specific_params: dict,
) -> str:
    """Generate the full S3 key for a judged scenario file.

    Path: projects/<project-slug>/judged-scenarios/<filename>

    Args:
        project_slug: The project's slug identifier.
        batch_id: The scenario batch identifier.
        model_id: The Bedrock model identifier.
        temperature: The temperature parameter used for inference.
        model_specific_params: Dictionary of model-specific parameters.

    Returns:
        The full S3 key for the judged scenario file.
    """
    filename = generate_judged_filename(batch_id, model_id, temperature, model_specific_params)
    return f"projects/{project_slug}/judged-scenarios/{filename}"
