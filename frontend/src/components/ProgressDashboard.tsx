import { useJobProgress } from "../hooks/useJobProgress";
import type { JobStatus, ModelJobProgress } from "../hooks/useJobProgress";

interface ProgressDashboardProps {
  /** The project slug for the job */
  projectSlug: string;
  /** The job ID to monitor (null if no job active) */
  jobId: string | null;
}

/**
 * Formats seconds into a human-readable duration (e.g., "5m 23s").
 */
function formatElapsed(seconds: number): string {
  if (seconds < 60) {
    return `${Math.round(seconds)}s`;
  }
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.round(seconds % 60);
  if (minutes < 60) {
    return `${minutes}m ${remainingSeconds}s`;
  }
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours}h ${remainingMinutes}m ${remainingSeconds}s`;
}

/**
 * Returns a status badge color class based on job status.
 */
function statusColor(status: JobStatus["status"]): string {
  switch (status) {
    case "running":
      return "bg-blue-100 text-blue-800";
    case "completed":
      return "bg-green-100 text-green-800";
    case "failed":
      return "bg-red-100 text-red-800";
    default:
      return "bg-gray-100 text-gray-800";
  }
}

/**
 * Dashboard component that polls a job's status.json and displays real-time progress.
 * Shows total scenarios, completed, failed, elapsed time, and per-model breakdown.
 * Warns when the job appears stale (no progress for 30+ seconds).
 */
export function ProgressDashboard({
  projectSlug,
  jobId,
}: ProgressDashboardProps) {
  const { status, isLoading, error, isStale } = useJobProgress({
    projectSlug,
    jobId,
  });

  if (!jobId) {
    return null;
  }

  if (isLoading) {
    return (
      <div className="p-4 text-sm text-gray-500">Loading job status…</div>
    );
  }

  if (error) {
    return (
      <div className="p-4 text-sm text-red-600">
        Failed to fetch job status:{" "}
        {error instanceof Error ? error.message : "Unknown error"}
      </div>
    );
  }

  if (!status) {
    return (
      <div className="p-4 text-sm text-gray-500">
        Waiting for job to start…
      </div>
    );
  }

  const progressPercent =
    status.totalScenarios > 0
      ? Math.round((status.completedScenarios / status.totalScenarios) * 100)
      : 0;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-base font-semibold text-gray-800">
          Job Progress
        </h3>
        <span
          className={`px-2 py-0.5 text-xs font-medium rounded-full ${statusColor(status.status)}`}
        >
          {status.status}
        </span>
      </div>

      {/* Stale warning */}
      {isStale && (
        <div
          className="px-3 py-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-md"
          role="alert"
        >
          ⚠ Progress appears stale. The task may have crashed or become
          unresponsive. No progress update received for 30+ seconds.
        </div>
      )}

      {/* Error message for failed jobs */}
      {status.status === "failed" && status.error && (
        <div
          className="px-3 py-2 text-sm text-red-800 bg-red-50 border border-red-200 rounded-md"
          role="alert"
        >
          Error: {status.error}
        </div>
      )}

      {/* Progress bar */}
      <div>
        <div className="flex items-center justify-between mb-1">
          <span className="text-xs text-gray-600">
            {status.completedScenarios} / {status.totalScenarios} scenarios
          </span>
          <span className="text-xs text-gray-600">{progressPercent}%</span>
        </div>
        <div className="w-full h-2 bg-gray-200 rounded-full overflow-hidden">
          <div
            className="h-full bg-blue-600 rounded-full transition-all duration-300"
            style={{ width: `${progressPercent}%` }}
            role="progressbar"
            aria-valuenow={progressPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Job progress"
          />
        </div>
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Total" value={status.totalScenarios} />
        <StatCard label="Completed" value={status.completedScenarios} />
        <StatCard label="Failed" value={status.failedScenarios} />
        <StatCard label="Elapsed" value={formatElapsed(status.elapsedSeconds)} />
      </div>

      {/* Per-model breakdown (evaluation jobs) */}
      {status.models && status.models.length > 0 && (
        <div className="mt-4">
          <h4 className="text-sm font-medium text-gray-700 mb-2">
            Per-Model Progress
          </h4>
          <div className="space-y-2">
            {status.models.map((model) => (
              <ModelProgressRow key={model.modelId} model={model} />
            ))}
          </div>
        </div>
      )}

      {/* Job metadata */}
      <div className="pt-2 border-t border-gray-100">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-gray-500">
          <dt>Job ID</dt>
          <dd className="font-mono truncate">{status.jobId}</dd>
          <dt>Type</dt>
          <dd className="capitalize">{status.jobType}</dd>
          <dt>Started</dt>
          <dd>{new Date(status.startedAt).toLocaleString()}</dd>
        </dl>
      </div>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="px-3 py-2 bg-gray-50 rounded-md">
      <p className="text-xs text-gray-500">{label}</p>
      <p className="text-sm font-semibold text-gray-800">{value}</p>
    </div>
  );
}

function ModelProgressRow({ model }: { model: ModelJobProgress }) {
  const percent =
    model.total > 0 ? Math.round((model.completed / model.total) * 100) : 0;

  return (
    <div className="px-3 py-2 bg-gray-50 rounded-md">
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs font-medium text-gray-700 truncate">
          {model.modelId}
        </span>
        <span className="text-xs text-gray-500">
          {model.completed}/{model.total}
          {model.failed > 0 && (
            <span className="ml-1 text-red-600">({model.failed} failed)</span>
          )}
        </span>
      </div>
      <div className="w-full h-1.5 bg-gray-200 rounded-full overflow-hidden">
        <div
          className="h-full bg-blue-500 rounded-full transition-all duration-300"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}
