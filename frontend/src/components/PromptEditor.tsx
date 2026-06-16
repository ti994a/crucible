import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getProjectConfig } from "../lib/project-service";
import { getS3Client } from "../lib/aws-clients";
import type { ProjectConfig } from "../types/project";

const bucket = import.meta.env.VITE_S3_BUCKET;

interface PromptEditorProps {
  /** The project slug to read/write prompts for */
  projectSlug: string;
}

/**
 * Saves an updated ProjectConfig back to S3 as project.json.
 */
async function saveProjectConfig(
  slug: string,
  config: ProjectConfig
): Promise<void> {
  const s3 = getS3Client();
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: `projects/${slug}/project.json`,
      Body: JSON.stringify(config, null, 2),
      ContentType: "application/json",
    })
  );
}

/**
 * Checks whether the generation prompt is set for a project config.
 * Returns a validation message if missing, or null if valid.
 */
export function validateGenerationPrompt(
  config: ProjectConfig | null | undefined
): string | null {
  if (!config || !config.generationPrompt.trim()) {
    return "A Generation Prompt is required before triggering scenario generation. Please author one in the Prompt Editor.";
  }
  return null;
}

/**
 * Checks whether the judgment prompt is set for a project config.
 * Returns a validation message if missing, or null if valid.
 */
export function validateJudgmentPrompt(
  config: ProjectConfig | null | undefined
): string | null {
  if (!config || !config.judgmentPrompt.trim()) {
    return "A Judgment Prompt is required before triggering evaluation. Please author one in the Prompt Editor.";
  }
  return null;
}

/**
 * Component for authoring and saving both the Generation Prompt and
 * the Judgment Prompt for a project. Prompts are stored as fields
 * within project.json in S3.
 */
export function PromptEditor({ projectSlug }: PromptEditorProps) {
  const queryClient = useQueryClient();

  const {
    data: projectConfig,
    isLoading,
    error,
  } = useQuery<ProjectConfig | null>({
    queryKey: ["project-config", projectSlug],
    queryFn: () => getProjectConfig(projectSlug),
    enabled: !!projectSlug,
  });

  const [generationPrompt, setGenerationPrompt] = useState("");
  const [judgmentPrompt, setJudgmentPrompt] = useState("");

  // Sync local state when project config loads
  useEffect(() => {
    if (projectConfig) {
      setGenerationPrompt(projectConfig.generationPrompt);
      setJudgmentPrompt(projectConfig.judgmentPrompt);
    }
  }, [projectConfig]);

  const saveGenerationMutation = useMutation({
    mutationFn: () => {
      if (!projectConfig) throw new Error("Project config not loaded");
      const updated: ProjectConfig = {
        ...projectConfig,
        generationPrompt,
      };
      return saveProjectConfig(projectSlug, updated);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["project-config", projectSlug],
      });
    },
  });

  const saveJudgmentMutation = useMutation({
    mutationFn: () => {
      if (!projectConfig) throw new Error("Project config not loaded");
      const updated: ProjectConfig = {
        ...projectConfig,
        judgmentPrompt,
      };
      return saveProjectConfig(projectSlug, updated);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["project-config", projectSlug],
      });
    },
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12 text-gray-500 text-sm">
        Loading project prompts…
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-4 text-red-600 text-sm">
        <p className="font-medium">Failed to load project configuration</p>
        <p className="mt-1 text-red-500">
          {error instanceof Error ? error.message : "Unknown error"}
        </p>
      </div>
    );
  }

  if (!projectConfig) {
    return (
      <div className="p-4 text-gray-500 text-sm">
        Project not found.
      </div>
    );
  }

  const generationDirty = generationPrompt !== projectConfig.generationPrompt;
  const judgmentDirty = judgmentPrompt !== projectConfig.judgmentPrompt;

  return (
    <div className="space-y-8">
      {/* Generation Prompt */}
      <section>
        <div className="flex items-center justify-between mb-2">
          <label
            htmlFor="generation-prompt"
            className="text-sm font-medium text-gray-800"
          >
            Generation Prompt
          </label>
          <button
            type="button"
            onClick={() => saveGenerationMutation.mutate()}
            disabled={
              saveGenerationMutation.isPending || !generationDirty
            }
            className="px-3 py-1 text-xs font-medium text-white bg-blue-600 rounded hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {saveGenerationMutation.isPending ? "Saving…" : "Save"}
          </button>
        </div>
        <p className="text-xs text-gray-500 mb-2">
          Instructs the Generation LLM on how to produce evaluation scenarios
          from your policies.
        </p>
        <textarea
          id="generation-prompt"
          value={generationPrompt}
          onChange={(e) => setGenerationPrompt(e.target.value)}
          placeholder="Enter your generation prompt here…"
          rows={8}
          className="w-full p-3 font-mono text-sm text-gray-800 bg-white border border-gray-300 rounded-md resize-y focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          aria-label="Generation Prompt"
          spellCheck={false}
        />
        {saveGenerationMutation.isError && (
          <p className="mt-1 text-xs text-red-600">
            Failed to save:{" "}
            {saveGenerationMutation.error instanceof Error
              ? saveGenerationMutation.error.message
              : "Unknown error"}
          </p>
        )}
        {saveGenerationMutation.isSuccess && !generationDirty && (
          <p className="mt-1 text-xs text-green-600">Saved successfully.</p>
        )}
        {!projectConfig.generationPrompt.trim() && (
          <p className="mt-1 text-xs text-amber-600">
            ⚠ No generation prompt saved. You must author a generation prompt
            before triggering scenario generation.
          </p>
        )}
      </section>

      {/* Judgment Prompt */}
      <section>
        <div className="flex items-center justify-between mb-2">
          <label
            htmlFor="judgment-prompt"
            className="text-sm font-medium text-gray-800"
          >
            Judgment Prompt
          </label>
          <button
            type="button"
            onClick={() => saveJudgmentMutation.mutate()}
            disabled={
              saveJudgmentMutation.isPending || !judgmentDirty
            }
            className="px-3 py-1 text-xs font-medium text-white bg-blue-600 rounded hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {saveJudgmentMutation.isPending ? "Saving…" : "Save"}
          </button>
        </div>
        <p className="text-xs text-gray-500 mb-2">
          Submitted to each Judgment LLM during evaluation, containing a
          scenario and requesting a compliance judgment.
        </p>
        <textarea
          id="judgment-prompt"
          value={judgmentPrompt}
          onChange={(e) => setJudgmentPrompt(e.target.value)}
          placeholder="Enter your judgment prompt here…"
          rows={8}
          className="w-full p-3 font-mono text-sm text-gray-800 bg-white border border-gray-300 rounded-md resize-y focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          aria-label="Judgment Prompt"
          spellCheck={false}
        />
        {saveJudgmentMutation.isError && (
          <p className="mt-1 text-xs text-red-600">
            Failed to save:{" "}
            {saveJudgmentMutation.error instanceof Error
              ? saveJudgmentMutation.error.message
              : "Unknown error"}
          </p>
        )}
        {saveJudgmentMutation.isSuccess && !judgmentDirty && (
          <p className="mt-1 text-xs text-green-600">Saved successfully.</p>
        )}
        {!projectConfig.judgmentPrompt.trim() && (
          <p className="mt-1 text-xs text-amber-600">
            ⚠ No judgment prompt saved. You must author a judgment prompt before
            triggering evaluation.
          </p>
        )}
      </section>
    </div>
  );
}
