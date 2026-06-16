import { useQuery } from "@tanstack/react-query";
import { listS3Folder, type S3ListResult } from "../lib/s3-helpers";

/**
 * TanStack Query hook for listing a folder in S3.
 * Uses delimiter-based navigation (ListObjectsV2 with Delimiter='/').
 * Lazy-loads subfolder contents only when the prefix is provided.
 */
export function useS3Tree(prefix: string, enabled = true) {
  return useQuery<S3ListResult>({
    queryKey: ["s3-tree", prefix],
    queryFn: () => listS3Folder(prefix),
    enabled,
    staleTime: 30_000,
  });
}
