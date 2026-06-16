/**
 * Deterministic output filename generation for judged scenario files.
 * Mirrors the Python version in backend/src/filename.py.
 *
 * Format: <batch-id>__<model-id>__<temp>__<params-hash>.json
 */

/**
 * Compute a stable SHA-256 hash (first 8 hex chars) of model-specific parameters.
 * Serializes with sorted keys and compact separators for determinism.
 */
export async function computeParamsHash(
  modelSpecificParams: Record<string, unknown>
): Promise<string> {
  const serialized = JSON.stringify(modelSpecificParams, Object.keys(modelSpecificParams).sort());
  // Use compact separators matching Python's json.dumps(separators=(",", ":"))
  // JSON.stringify already uses compact format by default (no spaces)
  const encoder = new TextEncoder();
  const data = encoder.encode(serialized);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const hashHex = hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
  return hashHex.slice(0, 8);
}

/**
 * Synchronous version using a precomputed hash value.
 * Useful for testing where the hash is already known.
 */
export function computeParamsHashSync(
  modelSpecificParams: Record<string, unknown>
): string {
  // For environments without crypto.subtle (tests), use a simple string hash
  const serialized = JSON.stringify(modelSpecificParams, Object.keys(modelSpecificParams).sort());
  let hash = 0;
  for (let i = 0; i < serialized.length; i++) {
    const char = serialized.charCodeAt(i);
    hash = ((hash << 5) - hash + char) | 0;
  }
  // Convert to hex, ensure 8 chars
  const hex = (hash >>> 0).toString(16).padStart(8, "0");
  return hex.slice(0, 8);
}

/**
 * Format temperature for use in filenames.
 * Ensures at least one decimal place. Matches Python's behavior.
 */
export function formatTemperature(temperature: number): string {
  // Avoid floating point weirdness
  const str = String(temperature);
  if (!str.includes(".")) {
    return str + ".0";
  }
  return str;
}

/**
 * Generate a deterministic filename for a judged scenario file.
 *
 * Format: <batch-id>__<model-id>__<temp>__<params-hash>.json
 *
 * Same inputs always produce the same filename.
 * Different inputs produce different filenames.
 */
export function generateJudgedFilename(
  batchId: string,
  modelId: string,
  temperature: number,
  paramsHash: string
): string {
  const tempStr = formatTemperature(temperature);
  return `${batchId}__${modelId}__${tempStr}__${paramsHash}.json`;
}

/**
 * Async version that computes the params hash internally.
 */
export async function generateJudgedFilenameAsync(
  batchId: string,
  modelId: string,
  temperature: number,
  modelSpecificParams: Record<string, unknown>
): Promise<string> {
  const paramsHash = await computeParamsHash(modelSpecificParams);
  return generateJudgedFilename(batchId, modelId, temperature, paramsHash);
}
