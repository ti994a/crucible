/**
 * Core TypeScript types for the Crucible project configuration and management.
 * These map directly to the project.json schema stored in S3.
 */

export interface InferenceParams {
  temperature?: number;
  maxTokens?: number;
  topP?: number;
}

export interface GenerationLlmConfig {
  modelId: string;
  params: InferenceParams;
}

export interface JudgmentLlmConfig {
  modelId: string;
  inferenceParams: InferenceParams;
  modelSpecificParams: Record<string, unknown>;
}

export interface ModelConfig {
  generationLlm: GenerationLlmConfig;
  judgmentLlms: JudgmentLlmConfig[];
}

export interface BatchConfiguration {
  policiesPerScenario: number;
  scenarioLength: "short" | "medium" | "long";
  batchSize: number;
  compliantRatio: number; // 0.0 to 1.0
  generationLlm: string; // model ID used for generation
  generationPrompt: string; // snapshot of prompt at generation time
}

export interface ProjectConfig {
  name: string;
  slug: string;
  description: string;
  createdAt: string; // ISO 8601
  generationPrompt: string;
  judgmentPrompt: string;
  modelConfig: ModelConfig;
  batchConfigs: Record<string, BatchConfiguration>; // keyed by batch-id
}
