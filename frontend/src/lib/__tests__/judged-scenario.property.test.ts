import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import type { JudgedScenario, JudgedScenarioFile } from "../judged-scenario";
import {
  validateTokenSum,
  validateJudgedStatusNullability,
  validateJudgedScenarioFile,
} from "../judged-scenario";

// Feature: crucible-eval-platform
// Property 7: JudgedScenarioFile round-trip (frontend)
// Property 9: Judged-status nullability (frontend)

/**
 * **Validates: Requirements 13.1, 13.3, 13.4**
 */

/** Arbitrary for a valid scenario-id */
const scenarioIdArb = fc
  .stringMatching(/^[a-zA-Z0-9_-]+$/u)
  .filter((s) => s.length > 0 && s.length <= 50);

/** Arbitrary for scenario-detail (non-empty string) */
const scenarioDetailArb = fc.string({ minLength: 1, maxLength: 200 });

/** Arbitrary for non-compliant-reason (non-empty string for non-compliant) */
const reasonArb = fc.string({ minLength: 1, maxLength: 200 });

/** Arbitrary for a valid ISO 8601 timestamp */
const isoTimestampArb = fc
  .date({
    min: new Date("2020-01-01T00:00:00Z"),
    max: new Date("2030-12-31T23:59:59Z"),
  })
  .map((d) => d.toISOString());

/** Arbitrary for model IDs */
const modelIdArb = fc
  .stringMatching(/^[a-zA-Z0-9._:-]+$/u)
  .filter((s) => s.length > 0 && s.length <= 80);

/** Arbitrary for model-specific params */
const modelParamsArb = fc.oneof(
  fc.constant({}),
  fc.record({ deepReasoning: fc.boolean() }),
  fc.record({ maxDepth: fc.nat({ max: 100 }) })
);

/** Arbitrary for a valid JudgedScenario with status "success" */
const successJudgedScenarioArb: fc.Arbitrary<JudgedScenario> = fc
  .tuple(
    scenarioIdArb,
    scenarioDetailArb,
    fc.boolean(),
    reasonArb,
    fc.nat({ max: 100000 }), // input tokens
    fc.nat({ max: 100000 }), // output tokens
    fc.nat({ max: 60000 }), // latency
    isoTimestampArb,
    modelIdArb,
    fc.double({ min: 0, max: 2, noNaN: true }),
    modelParamsArb,
    fc.boolean(), // judged-compliant
    fc.string({ minLength: 0, maxLength: 100 }) // judged-compliant-reason
  )
  .map(
    ([
      id,
      detail,
      isCompliant,
      reason,
      inputTokens,
      outputTokens,
      latency,
      dtm,
      model,
      temp,
      params,
      judgedCompliant,
      judgedReason,
    ]) => ({
      "scenario-id": id,
      "scenario-detail": detail,
      "is-compliant": isCompliant,
      "non-compliant-reason": isCompliant ? "" : reason,
      "judged-status": "success" as const,
      "judged-compliant": judgedCompliant,
      "judged-compliant-reason": judgedReason,
      "llm-judge-input-tokens": inputTokens,
      "llm-judge-output-tokens": outputTokens,
      "llm-judge-total-tokens": inputTokens + outputTokens,
      "llm-judge-latency-ms": latency,
      "judged-dtm": dtm,
      "llm-judge": model,
      "llm-judge-temp": temp,
      "llm-judge-params": params,
    })
  );

/** Arbitrary for a valid JudgedScenario with status "failed" */
const failedJudgedScenarioArb: fc.Arbitrary<JudgedScenario> = fc
  .tuple(
    scenarioIdArb,
    scenarioDetailArb,
    fc.boolean(),
    reasonArb,
    fc.nat({ max: 100000 }),
    fc.nat({ max: 100000 }),
    fc.nat({ max: 60000 }),
    isoTimestampArb,
    modelIdArb,
    fc.double({ min: 0, max: 2, noNaN: true }),
    modelParamsArb
  )
  .map(
    ([
      id,
      detail,
      isCompliant,
      reason,
      inputTokens,
      outputTokens,
      latency,
      dtm,
      model,
      temp,
      params,
    ]) => ({
      "scenario-id": id,
      "scenario-detail": detail,
      "is-compliant": isCompliant,
      "non-compliant-reason": isCompliant ? "" : reason,
      "judged-status": "failed" as const,
      "judged-compliant": null,
      "judged-compliant-reason": null,
      "llm-judge-input-tokens": inputTokens,
      "llm-judge-output-tokens": outputTokens,
      "llm-judge-total-tokens": inputTokens + outputTokens,
      "llm-judge-latency-ms": latency,
      "judged-dtm": dtm,
      "llm-judge": model,
      "llm-judge-temp": temp,
      "llm-judge-params": params,
    })
  );

/** Arbitrary for any valid JudgedScenario (success or failed) */
const judgedScenarioArb: fc.Arbitrary<JudgedScenario> = fc.oneof(
  successJudgedScenarioArb,
  failedJudgedScenarioArb
);

describe("Property 7: JudgedScenarioFile round-trip (frontend)", () => {
  it("serializing and deserializing a valid JudgedScenarioFile produces identical structure", () => {
    fc.assert(
      fc.property(
        fc.array(judgedScenarioArb, { minLength: 1, maxLength: 10 }),
        (scenarios) => {
          const file: JudgedScenarioFile = { scenarios };

          // Serialize to JSON and deserialize
          const json = JSON.stringify(file);
          const parsed = JSON.parse(json) as JudgedScenarioFile;

          // Verify structure is identical
          expect(parsed.scenarios).toHaveLength(scenarios.length);
          expect(parsed).toEqual(file);
        }
      ),
      { numRuns: 100 }
    );
  });

  it("token sum invariant holds: total = input + output for all generated scenarios", () => {
    fc.assert(
      fc.property(judgedScenarioArb, (scenario) => {
        expect(validateTokenSum(scenario)).toBe(true);
        expect(scenario["llm-judge-total-tokens"]).toBe(
          scenario["llm-judge-input-tokens"] +
            scenario["llm-judge-output-tokens"]
        );
      }),
      { numRuns: 200 }
    );
  });

  it("latency-ms is a non-negative integer for all generated scenarios", () => {
    fc.assert(
      fc.property(judgedScenarioArb, (scenario) => {
        expect(scenario["llm-judge-latency-ms"]).toBeGreaterThanOrEqual(0);
        expect(Number.isInteger(scenario["llm-judge-latency-ms"])).toBe(true);
      }),
      { numRuns: 100 }
    );
  });

  it("judged-dtm is a valid ISO 8601 timestamp", () => {
    fc.assert(
      fc.property(judgedScenarioArb, (scenario) => {
        const parsed = new Date(scenario["judged-dtm"]);
        expect(parsed.getTime()).not.toBeNaN();
        // ISO 8601 format check
        expect(scenario["judged-dtm"]).toMatch(
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/
        );
      }),
      { numRuns: 100 }
    );
  });

  it("validateJudgedScenarioFile returns true for valid generated files", () => {
    fc.assert(
      fc.property(
        fc.array(judgedScenarioArb, { minLength: 1, maxLength: 10 }),
        (scenarios) => {
          const file: JudgedScenarioFile = { scenarios };
          expect(validateJudgedScenarioFile(file)).toBe(true);
        }
      ),
      { numRuns: 100 }
    );
  });
});

describe("Property 9: Judged-status nullability (frontend)", () => {
  it("when judged-status is 'failed', judged-compliant and judged-compliant-reason are null", () => {
    fc.assert(
      fc.property(failedJudgedScenarioArb, (scenario) => {
        expect(scenario["judged-status"]).toBe("failed");
        expect(scenario["judged-compliant"]).toBeNull();
        expect(scenario["judged-compliant-reason"]).toBeNull();
        expect(validateJudgedStatusNullability(scenario)).toBe(true);
      }),
      { numRuns: 100 }
    );
  });

  it("when judged-status is 'success', judged-compliant and judged-compliant-reason are non-null", () => {
    fc.assert(
      fc.property(successJudgedScenarioArb, (scenario) => {
        expect(scenario["judged-status"]).toBe("success");
        expect(scenario["judged-compliant"]).not.toBeNull();
        expect(scenario["judged-compliant-reason"]).not.toBeNull();
        expect(validateJudgedStatusNullability(scenario)).toBe(true);
      }),
      { numRuns: 100 }
    );
  });

  it("validateJudgedStatusNullability correctly classifies any generated judged scenario", () => {
    fc.assert(
      fc.property(judgedScenarioArb, (scenario) => {
        // All generated scenarios should pass the nullability invariant
        expect(validateJudgedStatusNullability(scenario)).toBe(true);
      }),
      { numRuns: 200 }
    );
  });
});
