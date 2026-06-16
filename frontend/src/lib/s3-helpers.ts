import {
  ListObjectsV2Command,
  type _Object,
} from "@aws-sdk/client-s3";
import { getS3Client } from "./aws-clients";

const bucket = import.meta.env.VITE_S3_BUCKET;

/**
 * Metadata for a single S3 object as displayed in the UI.
 */
export interface S3FileInfo {
  key: string;
  filename: string; // last path segment
  lastModified: string; // ISO 8601
  size: number; // bytes
}

/**
 * Result of listing a "folder" in S3 using delimiter-based navigation.
 */
export interface S3ListResult {
  folders: string[]; // common prefixes (virtual folders)
  files: S3FileInfo[];
}

/**
 * Extracts the filename (last path segment) from a full S3 key.
 */
export function extractFilename(key: string): string {
  const segments = key.split("/").filter(Boolean);
  return segments[segments.length - 1] ?? "";
}

/**
 * Extracts S3FileInfo from a raw S3 object returned by ListObjectsV2.
 */
export function extractFileInfo(obj: _Object): S3FileInfo {
  const key = obj.Key ?? "";
  return {
    key,
    filename: extractFilename(key),
    lastModified: obj.LastModified?.toISOString() ?? "",
    size: obj.Size ?? 0,
  };
}

/**
 * Lists objects in a given S3 "folder" using delimiter-based navigation.
 * Returns both subfolders (common prefixes) and files at this level.
 */
export async function listS3Folder(prefix: string): Promise<S3ListResult> {
  const s3 = getS3Client();

  const command = new ListObjectsV2Command({
    Bucket: bucket,
    Prefix: prefix,
    Delimiter: "/",
  });

  const response = await s3.send(command);

  const folders =
    response.CommonPrefixes?.map((cp) => cp.Prefix ?? "").filter(Boolean) ?? [];

  const files =
    response.Contents?.filter((obj) => {
      // Exclude the prefix itself (the "folder" marker) and .keep files
      const key = obj.Key ?? "";
      return key !== prefix && !key.endsWith("/.keep");
    }).map(extractFileInfo) ?? [];

  return { folders, files };
}

/**
 * Extracts the display name for a folder prefix.
 * e.g., "projects/my-project/policies/" → "policies"
 */
export function extractFolderName(prefix: string): string {
  const trimmed = prefix.endsWith("/") ? prefix.slice(0, -1) : prefix;
  const segments = trimmed.split("/").filter(Boolean);
  return segments[segments.length - 1] ?? "";
}
