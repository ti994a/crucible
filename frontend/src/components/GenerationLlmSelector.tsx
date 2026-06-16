import { useQuery } from "@tanstack/react-query";
import {
  ListFoundationModelsCommand,
  type FoundationModelSummary,
} from "@aws-sdk/client-bedrock";
import { getBedrockClient } from "../lib/aws-clients";

interface GenerationLlmSelectorProps {
  /** Currently selected model ID */
  value: string;
  /** Callback when a model is selected */
  onChange: (modelId: string) => void;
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
 * Component for selecting a Generation LLM from available Bedrock models.
 * Fetches the model catalog via BedrockClient.ListFoundationModels.
 */
export function GenerationLlmSelector({
  value,
  onChange,
}: GenerationLlmSelectorProps) {
  const {
    data: models,
    isLoading,
    error,
  } = useQuery<FoundationModelSummary[]>({
    queryKey: ["bedrock-foundation-models"],
    queryFn: listFoundationModels,
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
  });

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

  // Filter to text-generation models that support on-demand inference
  const textModels = (models ?? []).filter(
    (m) =>
      m.outputModalities?.includes("TEXT") &&
      m.inferenceTypesSupported?.includes("ON_DEMAND")
  );

  return (
    <div>
      <label
        htmlFor="generation-llm-selector"
        className="block text-sm font-medium text-gray-700 mb-1"
      >
        Generation LLM
      </label>
      <select
        id="generation-llm-selector"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
        aria-label="Select Generation LLM"
      >
        <option value="">Select a model…</option>
        {textModels.map((model) => (
          <option key={model.modelId} value={model.modelId}>
            {model.modelName ?? model.modelId} ({model.providerName})
          </option>
        ))}
      </select>
      {!value && (
        <p className="mt-1 text-xs text-gray-500">
          Choose the model that will generate evaluation scenarios from your
          policies.
        </p>
      )}
    </div>
  );
}
