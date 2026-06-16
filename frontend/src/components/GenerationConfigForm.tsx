import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { GenerationLlmSelector } from "./GenerationLlmSelector";
import { validateGenerationPrompt } from "./PromptEditor";
import { getProjectConfig } from "../lib/project-service";
import { triggerGenerationTask } from "../lib/ecs-service";
import type { ProjectConfig } from "../types/project";

interface GenerationConfigFormProps {
  /** The project slug to generate scenarios for */
  projectSlug: string;
  /** Callback invoked with the new jobId after triggering */
  onJobTriggered: (jobId: string) => void;
}

/**
 * Form component for configuring and triggering scenario generation.
 * Allows the user to set Batch_Configuration parameters:
 * - Policies per scenario
 * - Scenario length (short/medium/long)
 * - Batch size
 * - Compliant ratio (0.0–1.0)
 * - Generation LLM
 */
export function GenerationConfigForm({
  projectSlug,
  onJobTriggered,
}: GenerationConfigFormProps) {
  const [policiesPerScenario, setPoliciesPerScenario] = useState(2);
  const [scenarioLength, setScenarioLength] = useState<
    "short" | "medium" | "long"
  >("medium");
  const [batchSize, setBatchSize] = useState(10);
  const [compliantRatio, setCompliantRatio] = useState(0.5);
  const [generationLlm, setGenerationLlm] = useState("");

  const { data: projectConfig } = useQuery<ProjectConfig | null>({
    queryKey: ["project-config", projectSlug],
    queryFn: () => getProjectConfig(projectSlug),
    enabled: !!projectSlug,
  });

  const triggerMutation = useMutation({
    mutationFn: async () => {
      // Validate generation prompt exists
      const promptError = validateGenerationPrompt(projectConfig);
      if (promptError) {
        throw new Error(promptError);
      }

      if (!generationLlm) {
        throw new Error("Please select a Generation LLM before triggering.");
      }

      const jobId = `gen-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const batchId = `batch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      await triggerGenerationTask({
        projectSlug,
        jobId,
        batchId,
        policiesPerScenario,
        scenarioLength,
        batchSize,
        compliantRatio,
        generationLlm,
      });

      return jobId;
    },
    onSuccess: (jobId) => {
      onJobTriggered(jobId);
    },
  });

  return (
    <div className="space-y-5">
      <h3 className="text-base font-semibold text-gray-800">
        Generation Configuration
      </h3>

      {/* Policies per scenario */}
      <div>
        <label
          htmlFor="policies-per-scenario"
          className="block text-sm font-medium text-gray-700 mb-1"
        >
          Policies per Scenario
        </label>
        <input
          id="policies-per-scenario"
          type="number"
          min={1}
          max={20}
          value={policiesPerScenario}
          onChange={(e) =>
            setPoliciesPerScenario(Math.max(1, parseInt(e.target.value) || 1))
          }
          className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          aria-label="Policies per Scenario"
        />
        <p className="mt-1 text-xs text-gray-500">
          Number of policies to entangle within each generated scenario.
        </p>
      </div>

      {/* Scenario length */}
      <div>
        <label
          htmlFor="scenario-length"
          className="block text-sm font-medium text-gray-700 mb-1"
        >
          Scenario Length
        </label>
        <select
          id="scenario-length"
          value={scenarioLength}
          onChange={(e) =>
            setScenarioLength(e.target.value as "short" | "medium" | "long")
          }
          className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          aria-label="Scenario Length"
        >
          <option value="short">Short</option>
          <option value="medium">Medium</option>
          <option value="long">Long</option>
        </select>
        <p className="mt-1 text-xs text-gray-500">
          Controls the level of detail in generated scenarios.
        </p>
      </div>

      {/* Batch size */}
      <div>
        <label
          htmlFor="batch-size"
          className="block text-sm font-medium text-gray-700 mb-1"
        >
          Batch Size
        </label>
        <input
          id="batch-size"
          type="number"
          min={1}
          max={1000}
          value={batchSize}
          onChange={(e) =>
            setBatchSize(Math.max(1, parseInt(e.target.value) || 1))
          }
          className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          aria-label="Batch Size"
        />
        <p className="mt-1 text-xs text-gray-500">
          Total number of scenarios to generate in this batch.
        </p>
      </div>

      {/* Compliant ratio */}
      <div>
        <label
          htmlFor="compliant-ratio"
          className="block text-sm font-medium text-gray-700 mb-1"
        >
          Compliant Ratio: {(compliantRatio * 100).toFixed(0)}%
        </label>
        <input
          id="compliant-ratio"
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={compliantRatio}
          onChange={(e) => setCompliantRatio(parseFloat(e.target.value))}
          className="w-full"
          aria-label="Compliant Ratio"
        />
        <p className="mt-1 text-xs text-gray-500">
          Proportion of scenarios that should be compliant (0–100%).
        </p>
      </div>

      {/* Generation LLM */}
      <GenerationLlmSelector value={generationLlm} onChange={setGenerationLlm} />

      {/* Trigger button */}
      <div className="pt-2">
        <button
          type="button"
          onClick={() => triggerMutation.mutate()}
          disabled={triggerMutation.isPending || !generationLlm}
          className="w-full px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          aria-label="Start Generation"
        >
          {triggerMutation.isPending
            ? "Triggering…"
            : "Start Scenario Generation"}
        </button>

        {triggerMutation.isError && (
          <p className="mt-2 text-sm text-red-600">
            {triggerMutation.error instanceof Error
              ? triggerMutation.error.message
              : "Failed to trigger generation."}
          </p>
        )}

        {triggerMutation.isSuccess && (
          <p className="mt-2 text-sm text-green-600">
            Generation job triggered successfully.
          </p>
        )}
      </div>
    </div>
  );
}
