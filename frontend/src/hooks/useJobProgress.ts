import { useQuery } from "@tanstack/react-query";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getS3Client } from "../lib/aws-clients";
import { useRef } from "react";

const bucket = import.meta.env.VITE_S3_BUCKET;

export interface ModelJobProgress {
  modelId: string;
  completed: number;
  failed: number;
  total: number;
}

export interface JobStatus {
  jobId: string;
  jobType: "generate" | "evaluate";
  projectSlug: string;
  startedAt: string;
  status: "running" | "completed" | "failed";
  totalScenarios: number;
  completedScenarios: number;
  failedScenarios: number;
  elapsedSeconds: number;
  models?: ModelJobProgress[];
  error?: string;
}

/**
 * Fetches the current job status from S3.
 */
async function fetchJobStatus(
  projectSlug: string,
  jobId: string
): Promise<JobStatus | null> {
  const s3 = getS3Client();
  try {
    const response = await s3.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: `projects/${projectSlug}/jobs/${jobId}/status.json`,
      })
    );
    const body = await response.Body?.transformToString();
    if (!body) return null;
    return JSON.parse(body) as JobStatus;
  } catch {
    return null;
  }
}

export interface UseJobProgressOptions {
  projectSlug: string;
  jobId: string | null;
}

export interface UseJobProgressResult {
  status: JobStatus | null | undefined;
  isLoading: boolean;
  error: Error | null;
  isStale: boolean;
}

/**
 * Hook that polls a job's status.json file from S3 with a 5-second interval.
 * Stops polling when the job reaches "completed" or "failed".
 * Detects stale progress when elapsedSeconds hasn't changed for 30+ seconds.
 */
export function useJobProgress({
  projectSlug,
  jobId,
}: UseJobProgressOptions): UseJobProgressResult {
  const lastElapsedRef = useRef<number | null>(null);
  const lastElapsedTimeRef = useRef<number>(Date.now());
  const isStaleRef = useRef(false);

  const query = useQuery<JobStatus | null>({
    queryKey: ["job-status", projectSlug, jobId],
    queryFn: () => fetchJobStatus(projectSlug, jobId!),
    enabled: !!projectSlug && !!jobId,
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data) return 5000;
      if (data.status === "completed" || data.status === "failed") {
        return false; // Stop polling
      }
      return 5000;
    },
  });

  // Stale detection: check if elapsedSeconds hasn't changed for 30+ seconds
  if (query.data && query.data.status === "running") {
    const currentElapsed = query.data.elapsedSeconds;
    if (lastElapsedRef.current !== null && currentElapsed === lastElapsedRef.current) {
      const timeSinceChange = (Date.now() - lastElapsedTimeRef.current) / 1000;
      isStaleRef.current = timeSinceChange >= 30;
    } else {
      lastElapsedRef.current = currentElapsed;
      lastElapsedTimeRef.current = Date.now();
      isStaleRef.current = false;
    }
  } else {
    isStaleRef.current = false;
  }

  return {
    status: query.data,
    isLoading: query.isLoading,
    error: query.error,
    isStale: isStaleRef.current,
  };
}
