import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import {
  generateJudgedFilename,
  formatTemperature,
  computeParamsHashSync,
} from "../filename";

// Feature: crucible-eval-platform
// Property 11: Filename generation (frontend)

/**
 * **Validates: Requirements 7.7, 7.8**
 *
 * For any combination of batch-id, model-id, temperature, and params-hash:
 * - Same inputs always produce the same filename (deterministic)
 * - Different inputs produce different filenames
 * - Filename follows the format: <batch-id>__<model-id>__<temp>__<params-hash>.json
 */

/** Arbitrary for batch IDs (alphanumeric + hyphens, no underscores — matches real batch IDs) */
const batchIdArb = fc
  .stringMatching(/^[a-zA-Z0-9-]+$/u)
  .filter((s) => s.length > 0 && s.length <= 50);

/** Arbitrary for model IDs (alphanumeric + dots/hyphens/colons, no underscores — matches real Bedrock model IDs) */
const modelIdArb = fc
  .stringMatching(/^[a-zA-Z0-9.:-]+$/u)
  .filter((s) => s.length > 0 && s.length <= 80);

/** Arbitrary for temperature values */
const temperatureArb = fc.double({
  min: 0,
  max: 2,
  noNaN: true,
  noDefaultInfinity: true,
});

/** Arbitrary for params hash (8 hex chars) */
const paramsHashArb = fc.stringMatching(/^[0-9a-f]{8}$/u);

/** Arbitrary for model-specific params */
const modelParamsArb = fc.oneof(
  fc.constant({}),
  fc.record({ deepReasoning: fc.boolean() }),
  fc.record({ maxDepth: fc.nat({ max: 100 }) }),
  fc.record({
    deepReasoning: fc.boolean(),
    budget: fc.nat({ max: 10000 }),
  })
);

describe("Property 11: Filename generation (frontend)", () => {
  it("same inputs always produce the same filename (deterministic)", () => {
    fc.assert(
      fc.property(
        batchIdArb,
        modelIdArb,
        temperatureArb,
        paramsHashArb,
        (batchId, modelId, temp, paramsHash) => {
          const filename1 = generateJudgedFilename(
            batchId,
            modelId,
            temp,
            paramsHash
          );
          const filename2 = generateJudgedFilename(
            batchId,
            modelId,
            temp,
            paramsHash
          );
          expect(filename1).toBe(filename2);
        }
      ),
      { numRuns: 200 }
    );
  });

  it("filename follows the format <batch-id>__<model-id>__<temp>__<params-hash>.json", () => {
    fc.assert(
      fc.property(
        batchIdArb,
        modelIdArb,
        temperatureArb,
        paramsHashArb,
        (batchId, modelId, temp, paramsHash) => {
          const filename = generateJudgedFilename(
            batchId,
            modelId,
            temp,
            paramsHash
          );

          // Must end with .json
          expect(filename.endsWith(".json")).toBe(true);

          // Must contain double-underscore separators
          const parts = filename.replace(".json", "").split("__");
          expect(parts).toHaveLength(4);

          // Parts should match inputs
          expect(parts[0]).toBe(batchId);
          expect(parts[1]).toBe(modelId);
          expect(parts[2]).toBe(formatTemperature(temp));
          expect(parts[3]).toBe(paramsHash);
        }
      ),
      { numRuns: 100 }
    );
  });

  it("different batch-ids produce different filenames", () => {
    fc.assert(
      fc.property(
        batchIdArb,
        batchIdArb.filter((s) => s.length > 1),
        modelIdArb,
        temperatureArb,
        paramsHashArb,
        (batchId1, batchId2, modelId, temp, paramsHash) => {
          fc.pre(batchId1 !== batchId2);
          const f1 = generateJudgedFilename(batchId1, modelId, temp, paramsHash);
          const f2 = generateJudgedFilename(batchId2, modelId, temp, paramsHash);
          expect(f1).not.toBe(f2);
        }
      ),
      { numRuns: 100 }
    );
  });

  it("different model-ids produce different filenames", () => {
    fc.assert(
      fc.property(
        batchIdArb,
        modelIdArb,
        modelIdArb.filter((s) => s.length > 1),
        temperatureArb,
        paramsHashArb,
        (batchId, modelId1, modelId2, temp, paramsHash) => {
          fc.pre(modelId1 !== modelId2);
          const f1 = generateJudgedFilename(batchId, modelId1, temp, paramsHash);
          const f2 = generateJudgedFilename(batchId, modelId2, temp, paramsHash);
          expect(f1).not.toBe(f2);
        }
      ),
      { numRuns: 100 }
    );
  });

  it("different params-hashes produce different filenames", () => {
    fc.assert(
      fc.property(
        batchIdArb,
        modelIdArb,
        temperatureArb,
        paramsHashArb,
        paramsHashArb,
        (batchId, modelId, temp, hash1, hash2) => {
          fc.pre(hash1 !== hash2);
          const f1 = generateJudgedFilename(batchId, modelId, temp, hash1);
          const f2 = generateJudgedFilename(batchId, modelId, temp, hash2);
          expect(f1).not.toBe(f2);
        }
      ),
      { numRuns: 100 }
    );
  });

  it("formatTemperature always includes at least one decimal place", () => {
    fc.assert(
      fc.property(temperatureArb, (temp) => {
        const formatted = formatTemperature(temp);
        expect(formatted).toContain(".");
      }),
      { numRuns: 200 }
    );
  });

  it("computeParamsHashSync is deterministic for same inputs", () => {
    fc.assert(
      fc.property(modelParamsArb, (params) => {
        const hash1 = computeParamsHashSync(params);
        const hash2 = computeParamsHashSync(params);
        expect(hash1).toBe(hash2);
        expect(hash1).toHaveLength(8);
      }),
      { numRuns: 100 }
    );
  });

  it("computeParamsHashSync produces different hashes for different params", () => {
    fc.assert(
      fc.property(modelParamsArb, modelParamsArb, (params1, params2) => {
        const s1 = JSON.stringify(params1, Object.keys(params1).sort());
        const s2 = JSON.stringify(params2, Object.keys(params2).sort());
        fc.pre(s1 !== s2);
        const hash1 = computeParamsHashSync(params1);
        const hash2 = computeParamsHashSync(params2);
        // Different serialized params should ideally produce different hashes
        // (collision is possible but extremely unlikely for a good hash)
        expect(hash1).not.toBe(hash2);
      }),
      { numRuns: 100 }
    );
  });
});
