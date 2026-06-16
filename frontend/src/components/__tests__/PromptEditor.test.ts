import { describe, it, expect } from "vitest";
import {
  validateGenerationPrompt,
  validateJudgmentPrompt,
} from "../PromptEditor";
import type { ProjectConfig } from "../../types/project";

function makeConfig(overrides: Partial<ProjectConfig> = {}): ProjectConfig {
  return {
    name: "Test Project",
    slug: "test-project",
    description: "A test",
    createdAt: "2024-01-01T00:00:00Z",
    generationPrompt: "",
    judgmentPrompt: "",
    modelConfig: {
      generationLlm: { modelId: "", params: {} },
      judgmentLlms: [],
    },
    batchConfigs: {},
    ...overrides,
  };
}

describe("validateGenerationPrompt", () => {
  it("returns error message when config is null", () => {
    const result = validateGenerationPrompt(null);
    expect(result).not.toBeNull();
    expect(result).toContain("Generation Prompt");
  });

  it("returns error message when config is undefined", () => {
    const result = validateGenerationPrompt(undefined);
    expect(result).not.toBeNull();
  });

  it("returns error message when generation prompt is empty string", () => {
    const config = makeConfig({ generationPrompt: "" });
    const result = validateGenerationPrompt(config);
    expect(result).not.toBeNull();
    expect(result).toContain("Generation Prompt");
  });

  it("returns error message when generation prompt is only whitespace", () => {
    const config = makeConfig({ generationPrompt: "   \n\t  " });
    const result = validateGenerationPrompt(config);
    expect(result).not.toBeNull();
  });

  it("returns null when generation prompt has content", () => {
    const config = makeConfig({
      generationPrompt: "Generate scenarios based on the following policies...",
    });
    const result = validateGenerationPrompt(config);
    expect(result).toBeNull();
  });
});

describe("validateJudgmentPrompt", () => {
  it("returns error message when config is null", () => {
    const result = validateJudgmentPrompt(null);
    expect(result).not.toBeNull();
    expect(result).toContain("Judgment Prompt");
  });

  it("returns error message when config is undefined", () => {
    const result = validateJudgmentPrompt(undefined);
    expect(result).not.toBeNull();
  });

  it("returns error message when judgment prompt is empty string", () => {
    const config = makeConfig({ judgmentPrompt: "" });
    const result = validateJudgmentPrompt(config);
    expect(result).not.toBeNull();
    expect(result).toContain("Judgment Prompt");
  });

  it("returns error message when judgment prompt is only whitespace", () => {
    const config = makeConfig({ judgmentPrompt: "  \n  " });
    const result = validateJudgmentPrompt(config);
    expect(result).not.toBeNull();
  });

  it("returns null when judgment prompt has content", () => {
    const config = makeConfig({
      judgmentPrompt: "Evaluate the following scenario for compliance...",
    });
    const result = validateJudgmentPrompt(config);
    expect(result).toBeNull();
  });
});
