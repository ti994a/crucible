import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getS3Client } from "../lib/aws-clients";

const bucket = import.meta.env.VITE_S3_BUCKET;

/**
 * Fetches a file's text content from S3 via GetObject.
 */
async function fetchFileContent(key: string): Promise<string> {
  const s3 = getS3Client();
  const command = new GetObjectCommand({ Bucket: bucket, Key: key });
  const response = await s3.send(command);
  const body = response.Body;
  if (!body) return "";
  return await body.transformToString();
}

/**
 * Writes text content to an S3 object via PutObject.
 */
async function putFileContent(key: string, content: string): Promise<void> {
  const s3 = getS3Client();
  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: content,
    ContentType: inferContentType(key),
  });
  await s3.send(command);
}

/**
 * Uploads a raw file (binary or text) to S3 via PutObject.
 */
async function uploadFile(key: string, file: File): Promise<void> {
  const s3 = getS3Client();
  const arrayBuffer = await file.arrayBuffer();
  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: new Uint8Array(arrayBuffer),
    ContentType: file.type || inferContentType(key),
  });
  await s3.send(command);
}

/**
 * Deletes an S3 object via DeleteObject.
 */
async function deleteFile(key: string): Promise<void> {
  const s3 = getS3Client();
  const command = new DeleteObjectCommand({ Bucket: bucket, Key: key });
  await s3.send(command);
}

/**
 * Infers a basic content type from the file extension.
 */
function inferContentType(key: string): string {
  const ext = key.split(".").pop()?.toLowerCase();
  switch (ext) {
    case "json":
      return "application/json";
    case "md":
      return "text/markdown";
    case "txt":
      return "text/plain";
    case "html":
      return "text/html";
    case "csv":
      return "text/csv";
    default:
      return "application/octet-stream";
  }
}

/**
 * TanStack Query hook for reading file content from S3.
 * Enabled only when a key is provided.
 */
export function useS3FileContent(key: string | null) {
  return useQuery<string>({
    queryKey: ["s3-file-content", key],
    queryFn: () => fetchFileContent(key!),
    enabled: !!key,
    staleTime: 10_000,
  });
}

/**
 * Mutation hook for saving (PutObject) file content to S3.
 * Invalidates both the file content cache and the parent folder listing.
 */
export function useS3FileSave() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ key, content }: { key: string; content: string }) =>
      putFileContent(key, content),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["s3-file-content", variables.key] });
      // Invalidate the parent folder listing so metadata refreshes
      const parentPrefix = variables.key.substring(0, variables.key.lastIndexOf("/") + 1);
      queryClient.invalidateQueries({ queryKey: ["s3-tree", parentPrefix] });
    },
  });
}

/**
 * Mutation hook for uploading a File object to S3.
 * Invalidates the parent folder listing on success.
 */
export function useS3FileUpload() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ key, file }: { key: string; file: File }) =>
      uploadFile(key, file),
    onSuccess: (_data, variables) => {
      const parentPrefix = variables.key.substring(0, variables.key.lastIndexOf("/") + 1);
      queryClient.invalidateQueries({ queryKey: ["s3-tree", parentPrefix] });
    },
  });
}

/**
 * Mutation hook for deleting a file from S3.
 * Invalidates the parent folder listing and removes the file content from cache.
 */
export function useS3FileDelete() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (key: string) => deleteFile(key),
    onSuccess: (_data, key) => {
      queryClient.invalidateQueries({ queryKey: ["s3-file-content", key] });
      const parentPrefix = key.substring(0, key.lastIndexOf("/") + 1);
      queryClient.invalidateQueries({ queryKey: ["s3-tree", parentPrefix] });
    },
  });
}
