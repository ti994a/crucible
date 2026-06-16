import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ListFoundationModelsCommand,
  type FoundationModelSummary,
} from "@aws-sdk/client-bedrock";
import { getBedrockClient } from "../lib/aws-clients";
import { ModelSpecificParams } from "./ModelSpecificParams";
import type { JudgmentLlmConfig, InferenceParams } from "../types/project";

interface JudgmentLlmSelectorProps {
  /** Current list of configured judgment LLMs */
  value: JudgmentLlmConfig[];
  /** Callback when the list changes */
  onChange: (configs: JudgmentLlmConfig[]) => void;
}

/**
 * Fetches the list of available Bedrock foundation models.
 */
async function listFoundationModels(): Promise<FoundationModelSummary[]> {
  const bedrock = getBedrockClient();
  const response = await bedrock.send(new ListFoundationModelsCommand({}));
  return response.modelSummaries ?? [];
}

/**
 * Component for selecting multiple Judgment LLMs with per-model inference
 * parameters (temperature, max tokens, top-p) and model-specific params.
 *
 * Users can add models from the Bedrock catalog, configure each independently,
 * and remove models from the configuration.
 */
export function JudgmentLlmSelector({
  value,
  onChange,
}: JudgmentLlmSelectorProps) {
  const [addModelId, setAddModelId] = useState("");

  const {
    data: models,
    isLoading,
    error,
  } = useQuery<FoundationModelSummary[]>({
    queryKey: ["bedrock-foundation-models"],
    queryFn: listFoundationModels,
    staleTime: 5 * 60 * 1000,
  });

  // Filter to text-generation models that support on-demand inference
  const textModels = (models ?? []).filter(
    (m) =>
      m.outputModalities?.includes("TEXT") &&
      m.inferenceTypesSupported?.includes("ON_DEMAND")
  );

  const handleAddModel = () => {
    if (!addModelId) return;
    // Prevent duplicate model IDs
    if (value.some((c) => c.modelId === addModelId)) return;

    const newConfig: JudgmentLlmConfig = {
      modelId: addModelId,
      inferenceParams: {},
      modelSpecificParams: {},
    };
    onChange([...value, newConfig]);
    setAddModelId("");
  };

  const handleRemoveModel = (index: number) => {
    const updated = value.filter((_, i) => i !== index);
    onChange(updated);
  };

  const handleUpdateInferenceParams = (
    index: number,
    params: InferenceParams
  ) => {
    const updated = [...value];
    updated[index] = { ...updated[index], inferenceParams: params };
    onChange(updated);
  };

  const handleUpdateModelSpecificParams = (
    index: number,
    params: Record<string, unknown>
  ) => {
    const updated = [...value];
    updated[index] = { ...updated[index], modelSpecificParams: params };
    onChange(updated);
  };

  if (isLoading) {
    return (
      <div className="text-sm text-gray-500">Loading available models…</div>
    );
  }

  if (error) {
    return (
      <div className="text-sm text-red-600">
        Failed to load models:{" "}
        {error instanceof Error ? error.message : "Unknown error"}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">
          Judgment LLMs
        </label>
        <p className="text-xs text-gray-500 mb-2">
          Select one or more models to evaluate scenarios. Each model can have
          independent inference parameters.
        </p>
      </div>

      {/* Add model selector */}
      <div className="flex gap-2">
        <select
          value={addModelId}
          onChange={(e) => setAddModelId(e.target.value)}
          className="flex-1 px-3 py-2 text-sm bg-white border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          aria-label="Select a model to add"
        >
          <option value="">Add a model…</option>
          {textModels
            .filter((m) => !value.some((c) => c.modelId === m.modelId))
            .map((model) => (
              <option key={model.modelId} value={model.modelId}>
                {model.modelName ?? model.modelId} ({model.providerName})
              </option>
            ))}
        </select>
        <button
          type="button"
          onClick={handleAddModel}
          disabled={!addModelId}
          className="px-3 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          aria-label="Add selected model"
        >
          Add
        </button>
      </div>

      {/* Configured models list */}
      {value.length === 0 && (
        <p className="text-xs text-amber-600">
          ⚠ No Judgment LLMs configured. Add at least one model to run
          evaluations.
        </p>
      )}

      <div className="space-y-3">
        {value.map((config, index) => (
          <ModelConfigCard
            key={`${config.modelId}-${index}`}
            config={config}
            modelSummary={textModels.find(
              (m) => m.modelId === config.modelId
            )}
            onUpdateInferenceParams={(params) =>
              handleUpdateInferenceParams(index, params)
            }
            onUpdateModelSpecificParams={(params) =>
              handleUpdateModelSpecificParams(index, params)
            }
            onRemove={() => handleRemoveModel(index)}
          />
        ))}
      </div>
    </div>
  );
}

interface ModelConfigCardProps {
  config: JudgmentLlmConfig;
  modelSummary?: FoundationModelSummary;
  onUpdateInferenceParams: (params: InferenceParams) => void;
  onUpdateModelSpecificParams: (params: Record<string, unknown>) => void;
  onRemove: () => void;
}

function ModelConfigCard({
  config,
  modelSummary,
  onUpdateInferenceParams,
  onUpdateModelSpecificParams,
  onRemove,
}: ModelConfigCardProps) {
  const displayName =
    modelSummary?.modelName ?? config.modelId;
  const provider = modelSummary?.providerName ?? "";

  return (
    <div className="p-3 bg-gray-50 border border-gray-200 rounded-md">
      <div className="flex items-center justify-between mb-2">
        <div>
          <span className="text-sm font-medium text-gray-800">
            {displayName}
          </span>
          {provider && (
            <span className="ml-2 text-xs text-gray-500">({provider})</span>
          )}
        </div>
        <button
          type="button"
          onClick={onRemove}
          className="text-xs text-red-600 hover:text-red-800 transition-colors"
          aria-label={`Remove ${displayName}`}
        >
          Remove
        </button>
      </div>

      {/* Inference Parameters */}
      <div className="grid grid-cols-3 gap-2 mt-2">
        <div>
          <label
            htmlFor={`temp-${config.modelId}`}
            className="block text-xs text-gray-600"
          >
            Temperature
          </label>
          <input
            id={`temp-${config.modelId}`}
            type="number"
            min={0}
            max={2}
            step={0.1}
            value={config.inferenceParams.temperature ?? ""}
            onChange={(e) =>
              onUpdateInferenceParams({
                ...config.inferenceParams,
                temperature: e.target.value
                  ? Number(e.target.value)
                  : undefined,
              })
            }
            placeholder="default"
            className="w-full mt-0.5 px-2 py-1 text-xs border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-500"
            aria-label={`Temperature for ${config.modelId}`}
          />
        </div>
        <div>
          <label
            htmlFor={`max-tokens-${config.modelId}`}
            className="block text-xs text-gray-600"
          >
            Max Tokens
          </label>
          <input
            id={`max-tokens-${config.modelId}`}
            type="number"
            min={1}
            max={200000}
            step={1}
            value={config.inferenceParams.maxTokens ?? ""}
            onChange={(e) =>
              onUpdateInferenceParams({
                ...config.inferenceParams,
                maxTokens: e.target.value
                  ? Number(e.target.value)
                  : undefined,
              })
            }
            placeholder="default"
            className="w-full mt-0.5 px-2 py-1 text-xs border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-500"
            aria-label={`Max tokens for ${config.modelId}`}
          />
        </div>
        <div>
          <label
            htmlFor={`top-p-${config.modelId}`}
            className="block text-xs text-gray-600"
          >
            Top-P
          </label>
          <input
            id={`top-p-${config.modelId}`}
            type="number"
            min={0}
            max={1}
            step={0.05}
            value={config.inferenceParams.topP ?? ""}
            onChange={(e) =>
              onUpdateInferenceParams({
                ...config.inferenceParams,
                topP: e.target.value
                  ? Number(e.target.value)
                  : undefined,
              })
            }
            placeholder="default"
            className="w-full mt-0.5 px-2 py-1 text-xs border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-500"
            aria-label={`Top-P for ${config.modelId}`}
          />
        </div>
      </div>

      {/* Model-specific parameters (conditionally shown) */}
      <ModelSpecificParams
        modelId={config.modelId}
        modelSummary={modelSummary}
        value={config.modelSpecificParams}
        onChange={onUpdateModelSpecificParams}
      />
    </div>
  );
}
