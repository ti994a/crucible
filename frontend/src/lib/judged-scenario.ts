/**
 * TypeScript types and utilities for judged scenario handling in the frontend.
 * Mirrors the Python schemas defined in backend/src/schemas.py.
 */

export interface Scenario {
  "scenario-id": string;
  "scenario-detail": string;
  "is-compliant": boolean;
  "non-compliant-reason": string;
}

export interface JudgedScenario extends Scenario {
  "judged-status": "success" | "failed";
  "judged-compliant": boolean | null;
  "judged-compliant-reason": string | null;
  "llm-judge-input-tokens": number;
  "llm-judge-output-tokens": number;
  "llm-judge-total-tokens": number;
  "llm-judge-latency-ms": number;
  "judged-dtm": string;
  "llm-judge": string;
  "llm-judge-temp": number;
  "llm-judge-params": Record<string, unknown>;
}

export interface JudgedScenarioFile {
  scenarios: JudgedScenario[];
}

/**
 * Validates the token sum invariant: total = input + output.
 */
export function validateTokenSum(scenario: JudgedScenario): boolean {
  return (
    scenario["llm-judge-total-tokens"] ===
    scenario["llm-judge-input-tokens"] + scenario["llm-judge-output-tokens"]
  );
}

/**
 * Validates judged-status conditional nullability:
 * - "failed" → judged-compliant and judged-compliant-reason must be null
 * - "success" → judged-compliant and judged-compliant-reason must be non-null
 */
export function validateJudgedStatusNullability(
  scenario: JudgedScenario
): boolean {
  if (scenario["judged-status"] === "failed") {
    return (
      scenario["judged-compliant"] === null &&
      scenario["judged-compliant-reason"] === null
    );
  }
  if (scenario["judged-status"] === "success") {
    return (
      scenario["judged-compliant"] !== null &&
      scenario["judged-compliant-reason"] !== null
    );
  }
  return false;
}

/**
 * Validates a JudgedScenarioFile structure:
 * - Has a scenarios array
 * - Each scenario has valid token sum
 * - Each scenario has valid status nullability
 */
export function validateJudgedScenarioFile(file: JudgedScenarioFile): boolean {
  if (!Array.isArray(file.scenarios)) return false;
  return file.scenarios.every(
    (s) => validateTokenSum(s) && validateJudgedStatusNullability(s)
  );
}
