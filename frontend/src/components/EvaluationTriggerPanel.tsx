import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { validateJudgmentPrompt } from "./PromptEditor";
import { triggerEvaluationTask } from "../lib/ecs-service";
import { getProjectConfig } from "../lib/project-service";
import { ProgressDashboard } from "./ProgressDashboard";
import type { ProjectConfig } from "../types/project";

interface EvaluationTriggerPanelProps {
  /** Project slug for the evaluation */
  projectSlug: string;
  /** The scenario batch ID to evaluate */
  batchId: string;
}

/**
 * Panel that validates the judgment prompt exists, then triggers an ECS
 * RunTask with JOB_TYPE=evaluate. Shows validation errors if prerequisites
 * are not met. After triggering, displays the ProgressDashboard with
 * per-model breakdown.
 */
export function EvaluationTriggerPanel({
  projectSlug,
  batchId,
}: EvaluationTriggerPanelProps) {
  const [isTriggering, setIsTriggering] = useState(false);
  const [triggerError, setTriggerError] = useState<string | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);

  const { data: projectConfig } = useQuery<ProjectConfig | null>({
    queryKey: ["project-config", projectSlug],
    queryFn: () => getProjectConfig(projectSlug),
    enabled: !!projectSlug,
  });

  const validationError = validateJudgmentPrompt(projectConfig);
  const hasJudgmentLlms =
    projectConfig?.modelConfig?.judgmentLlms &&
    projectConfig.modelConfig.judgmentLlms.length > 0;

  const canTrigger =
    !validationError && hasJudgmentLlms && !!batchId && !isTriggering;

  const handleTrigger = async () => {
    if (!canTrigger) return;

    setIsTriggering(true);
    setTriggerError(null);

    const jobId = `eval-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    try {
      await triggerEvaluationTask({
        projectSlug,
        jobId,
        batchId,
      });
      setActiveJobId(jobId);
    } catch (err) {
      setTriggerError(
        err instanceof Error ? err.message : "Failed to trigger evaluation"
      );
    } finally {
      setIsTriggering(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold text-gray-800">
          Trigger Evaluation
        </h3>
        <p className="text-xs text-gray-500 mt-0.5">
          Run all configured Judgment LLMs against the selected scenario batch.
        </p>
      </div>

      {/* Validation messages */}
      {validationError && (
        <div
          className="px-3 py-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-md"
          role="alert"
        >
          {validationError}
        </div>
      )}

      {!hasJudgmentLlms && !validationError && (
        <div
          className="px-3 py-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-md"
          role="alert"
        >
          No Judgment LLMs configured. Please add at least one model in the
          Model Configuration section before triggering evaluation.
        </div>
      )}

      {!batchId && (
        <div
          className="px-3 py-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-md"
          role="alert"
        >
          No scenario batch selected. Please select a batch to evaluate.
        </div>
      )}

      {/* Trigger error */}
      {triggerError && (
        <div
          className="px-3 py-2 text-sm text-red-800 bg-red-50 border border-red-200 rounded-md"
          role="alert"
        >
          {triggerError}
        </div>
      )}

      {/* Model summary */}
      {hasJudgmentLlms && (
        <div className="text-xs text-gray-600">
          <span className="font-medium">
            {projectConfig!.modelConfig.judgmentLlms.length}
          </span>{" "}
          model{projectConfig!.modelConfig.judgmentLlms.length !== 1 ? "s" : ""}{" "}
          configured:{" "}
          {projectConfig!.modelConfig.judgmentLlms
            .map((m) => m.modelId)
            .join(", ")}
        </div>
      )}

      {/* Trigger button */}
      <button
        type="button"
        onClick={handleTrigger}
        disabled={!canTrigger}
        className="w-full px-4 py-2 text-sm font-medium text-white bg-green-600 rounded-md hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        aria-label="Start evaluation"
      >
        {isTriggering ? "Starting Evaluation…" : "Start Evaluation"}
      </button>

      {/* Progress Dashboard */}
      {activeJobId && (
        <div className="mt-4 p-4 border border-gray-200 rounded-md">
          <ProgressDashboard projectSlug={projectSlug} jobId={activeJobId} />
        </div>
      )}
    </div>
  );
}
