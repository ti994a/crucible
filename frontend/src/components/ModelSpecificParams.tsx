import type { FoundationModelSummary } from "@aws-sdk/client-bedrock";

/**
 * Known model capability identifiers for conditional UI.
 * Based on Model_Capabilities concept from the design.
 */
export interface ModelCapability {
  id: string;
  label: string;
  description: string;
  type: "boolean" | "number";
  defaultValue: unknown;
}

/**
 * Returns model-specific capabilities based on the model ID.
 * Currently supports Nova deep reasoning as a known capability.
 */
export function getModelCapabilities(modelId: string): ModelCapability[] {
  // Amazon Nova models support deep reasoning
  if (modelId.includes("amazon.nova")) {
    return [
      {
        id: "deepReasoning",
        label: "Deep Reasoning",
        description:
          "Enable extended reasoning mode for more thorough analysis (increases latency and cost).",
        type: "boolean",
        defaultValue: false,
      },
    ];
  }

  return [];
}

interface ModelSpecificParamsProps {
  /** Currently selected model ID */
  modelId: string;
  /** Available model metadata from Bedrock (optional, for future expansion) */
  modelSummary?: FoundationModelSummary;
  /** Current model-specific parameter values */
  value: Record<string, unknown>;
  /** Callback when parameters change */
  onChange: (params: Record<string, unknown>) => void;
}

/**
 * Component that conditionally renders model-specific parameter controls
 * based on the selected model's capabilities.
 * Only shows parameters applicable to the selected model family.
 */
export function ModelSpecificParams({
  modelId,
  value,
  onChange,
}: ModelSpecificParamsProps) {
  const capabilities = getModelCapabilities(modelId);

  if (capabilities.length === 0) {
    return null;
  }

  return (
    <div className="mt-2 pl-4 border-l-2 border-gray-200">
      <p className="text-xs font-medium text-gray-600 mb-1">
        Model-Specific Options
      </p>
      <div className="space-y-2">
        {capabilities.map((cap) => (
          <CapabilityControl
            key={cap.id}
            capability={cap}
            value={value[cap.id] ?? cap.defaultValue}
            onChange={(v) => onChange({ ...value, [cap.id]: v })}
          />
        ))}
      </div>
    </div>
  );
}

function CapabilityControl({
  capability,
  value,
  onChange,
}: {
  capability: ModelCapability;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  if (capability.type === "boolean") {
    return (
      <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
        <input
          type="checkbox"
          checked={Boolean(value)}
          onChange={(e) => onChange(e.target.checked)}
          className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
          aria-label={capability.label}
        />
        <span>{capability.label}</span>
        <span className="text-gray-400" title={capability.description}>
          ⓘ
        </span>
      </label>
    );
  }

  if (capability.type === "number") {
    return (
      <div className="flex items-center gap-2 text-xs text-gray-700">
        <label htmlFor={`msp-${capability.id}`}>{capability.label}</label>
        <input
          id={`msp-${capability.id}`}
          type="number"
          value={Number(value) || 0}
          onChange={(e) => onChange(Number(e.target.value))}
          className="w-20 px-2 py-1 border border-gray-300 rounded text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
          aria-label={capability.label}
        />
      </div>
    );
  }

  return null;
}
