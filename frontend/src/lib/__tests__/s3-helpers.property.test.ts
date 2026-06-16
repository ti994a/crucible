import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { extractFilename, extractFileInfo } from "../s3-helpers";

// Feature: crucible-eval-platform, Property 14: S3 metadata extraction correctness

/**
 * **Validates: Requirements 1.3**
 *
 * For any S3 ListObjectsV2 response containing objects with Key, LastModified,
 * and Size fields, the metadata extraction function should correctly produce
 * filename (last path segment of Key), lastModified (ISO string), and size
 * (integer bytes) for each entry.
 */

/** Arbitrary that generates a non-empty S3 key with at least one path segment */
const s3KeyArb = fc
  .array(
    fc.stringMatching(/^[a-zA-Z0-9._-]+$/u).filter((s) => s.length > 0),
    { minLength: 1, maxLength: 6 }
  )
  .map((segments) => segments.join("/"));

/** Arbitrary that generates a valid Date object for LastModified */
const dateArb = fc.date({
  min: new Date("2000-01-01T00:00:00Z"),
  max: new Date("2099-12-31T23:59:59Z"),
});

/** Arbitrary that generates a non-negative integer size in bytes */
const sizeArb = fc.nat({ max: 10_000_000_000 });

describe("Property 14: S3 metadata extraction correctness", () => {
  it("extractFilename returns the last path segment for any key with segments", () => {
    fc.assert(
      fc.property(s3KeyArb, (key) => {
        const filename = extractFilename(key);
        const segments = key.split("/").filter(Boolean);
        const expectedFilename = segments[segments.length - 1];
        expect(filename).toBe(expectedFilename);
      }),
      { numRuns: 100 }
    );
  });

  it("extractFileInfo produces a valid ISO string for lastModified when LastModified is provided", () => {
    fc.assert(
      fc.property(s3KeyArb, dateArb, sizeArb, (key, lastModified, size) => {
        const result = extractFileInfo({ Key: key, LastModified: lastModified, Size: size });

        // lastModified should be a valid ISO string
        expect(result.lastModified).toBe(lastModified.toISOString());
        // Parsing it back should produce a valid date
        const parsed = new Date(result.lastModified);
        expect(parsed.getTime()).not.toBeNaN();
      }),
      { numRuns: 100 }
    );
  });

  it("extractFileInfo produces a non-negative integer size", () => {
    fc.assert(
      fc.property(s3KeyArb, dateArb, sizeArb, (key, lastModified, size) => {
        const result = extractFileInfo({ Key: key, LastModified: lastModified, Size: size });

        expect(result.size).toBe(size);
        expect(Number.isInteger(result.size)).toBe(true);
        expect(result.size).toBeGreaterThanOrEqual(0);
      }),
      { numRuns: 100 }
    );
  });

  it("extractFileInfo correctly extracts filename as last path segment", () => {
    fc.assert(
      fc.property(s3KeyArb, dateArb, sizeArb, (key, lastModified, size) => {
        const result = extractFileInfo({ Key: key, LastModified: lastModified, Size: size });

        const segments = key.split("/").filter(Boolean);
        const expectedFilename = segments[segments.length - 1];
        expect(result.filename).toBe(expectedFilename);
      }),
      { numRuns: 100 }
    );
  });

  it("extractFileInfo preserves the original key", () => {
    fc.assert(
      fc.property(s3KeyArb, dateArb, sizeArb, (key, lastModified, size) => {
        const result = extractFileInfo({ Key: key, LastModified: lastModified, Size: size });
        expect(result.key).toBe(key);
      }),
      { numRuns: 100 }
    );
  });
});
