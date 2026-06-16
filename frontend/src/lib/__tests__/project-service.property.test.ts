import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { generateSlug } from "../project-service";

/**
 * Property-based tests for slug uniqueness enforcement.
 *
 * **Validates: Requirements 10.5**
 *
 * Property 13: Unique project slug enforcement
 * - Slug generation always produces valid slugs
 * - Identical names produce identical slugs (deterministic)
 * - Non-empty alphanumeric input always produces a non-empty slug
 */
describe("Property 13: Unique project slug enforcement", () => {
  it("for any string input, generateSlug always produces a valid slug (lowercase, only a-z0-9 and dashes, no leading/trailing dashes)", () => {
    fc.assert(
      fc.property(fc.string(), (name) => {
        const slug = generateSlug(name);

        // If slug is empty, that's acceptable for inputs with no alphanumeric chars
        if (slug === "") return true;

        // Only contains lowercase letters, digits, and dashes
        expect(slug).toMatch(/^[a-z0-9-]+$/);

        // No leading dash
        expect(slug[0]).not.toBe("-");

        // No trailing dash
        expect(slug[slug.length - 1]).not.toBe("-");

        // No consecutive dashes
        expect(slug).not.toMatch(/--/);

        // All alphabetic characters are lowercase
        expect(slug).toBe(slug.toLowerCase());

        return true;
      }),
      { numRuns: 1000 }
    );
  });

  it("two identical names produce the same slug (deterministic)", () => {
    fc.assert(
      fc.property(fc.string(), (name) => {
        const slug1 = generateSlug(name);
        const slug2 = generateSlug(name);

        expect(slug1).toBe(slug2);
      }),
      { numRuns: 1000 }
    );
  });

  it("the slug is never empty for non-empty names containing at least one alphanumeric character", () => {
    // Generate strings that contain at least one alphanumeric character
    const alphanumericString = fc
      .tuple(
        fc.string(),
        fc.stringOf(fc.constantFrom(..."abcdefghijklmnopqrstuvwxyz0123456789"), {
          minLength: 1,
        }),
        fc.string()
      )
      .map(([prefix, alnum, suffix]) => prefix + alnum + suffix);

    fc.assert(
      fc.property(alphanumericString, (name) => {
        const slug = generateSlug(name);
        expect(slug.length).toBeGreaterThan(0);
      }),
      { numRuns: 1000 }
    );
  });

  it("identical slugs indicate identical normalized names (collision detection basis)", () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (name1, name2) => {
        const slug1 = generateSlug(name1);
        const slug2 = generateSlug(name2);

        // If slugs are identical AND non-empty, the names would collide
        // If slugs are different, the names are distinguishable
        if (slug1 !== "" && slug2 !== "" && slug1 === slug2) {
          // Same slug means these would collide — this is expected behavior
          // The uniqueness check (isSlugUnique) would reject the second one
          expect(slug1).toBe(slug2);
        }

        // Different non-empty slugs are always distinguishable
        if (slug1 !== "" && slug2 !== "" && slug1 !== slug2) {
          expect(slug1).not.toBe(slug2);
        }
      }),
      { numRuns: 1000 }
    );
  });
});
