import { describe, it, expect } from "vitest";
import { generateSlug } from "../project-service";

describe("generateSlug", () => {
  it("converts a simple name to lowercase dashes", () => {
    expect(generateSlug("My Project")).toBe("my-project");
  });

  it("handles multiple spaces", () => {
    expect(generateSlug("  Hello   World  ")).toBe("hello-world");
  });

  it("removes special characters", () => {
    expect(generateSlug("Project @#$% Name!")).toBe("project-name");
  });

  it("collapses multiple dashes", () => {
    expect(generateSlug("a---b")).toBe("a-b");
  });

  it("trims leading and trailing dashes", () => {
    expect(generateSlug("-hello-")).toBe("hello");
  });

  it("handles already-slug-formatted strings", () => {
    expect(generateSlug("my-project")).toBe("my-project");
  });

  it("returns empty string for invalid input", () => {
    expect(generateSlug("@#$%")).toBe("");
  });

  it("preserves numbers", () => {
    expect(generateSlug("Project 123")).toBe("project-123");
  });

  it("handles mixed case and special chars", () => {
    expect(generateSlug("NIST OSCAL Eval (v2)")).toBe("nist-oscal-eval-v2");
  });
});
