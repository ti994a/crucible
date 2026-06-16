import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { useS3Tree } from "../hooks/useS3Tree";
import { getS3Client } from "../lib/aws-clients";

const bucket = import.meta.env.VITE_S3_BUCKET;

interface PoliciesViewProps {
  projectSlug: string;
}

/**
 * Displays files in a project's policies/ subfolder and supports uploading .md files.
 */
export function PoliciesView({ projectSlug }: PoliciesViewProps) {
  const prefix = `projects/${projectSlug}/policies/`;
  const { data, isLoading, isError, error } = useS3Tree(prefix);
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      const s3 = getS3Client();
      const key = `${prefix}${file.name}`;
      const body = await file.arrayBuffer();

      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: new Uint8Array(body),
          ContentType: "text/markdown",
        })
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["s3-tree", prefix] });
      setUploadError(null);
    },
    onError: (err) => {
      setUploadError(
        err instanceof Error ? err.message : "Upload failed."
      );
    },
  });

  function handleUploadClick() {
    fileInputRef.current?.click();
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setUploadError(null);

    for (const file of Array.from(files)) {
      if (!file.name.endsWith(".md")) {
        setUploadError("Only .md files can be uploaded to the policies folder.");
        continue;
      }
      uploadMutation.mutate(file);
    }

    // Reset input so the same file can be re-uploaded if needed
    e.target.value = "";
  }

  function formatBytes(bytes: number): string {
    if (bytes === 0) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    const value = bytes / Math.pow(1024, i);
    return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }

  function formatDate(iso: string): string {
    if (!iso) return "—";
    return new Date(iso).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-base font-medium text-gray-900">Policies</h3>
        <button
          onClick={handleUploadClick}
          disabled={uploadMutation.isPending}
          className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50"
        >
          {uploadMutation.isPending ? "Uploading..." : "Upload .md"}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".md"
          multiple
          onChange={handleFileChange}
          className="hidden"
          aria-label="Upload markdown policy files"
        />
      </div>

      {uploadError && (
        <p className="text-red-600 text-sm mb-3" role="alert">
          {uploadError}
        </p>
      )}

      {isLoading && (
        <p className="text-gray-500 text-sm">Loading policies...</p>
      )}

      {isError && (
        <p className="text-red-600 text-sm" role="alert">
          {error instanceof Error
            ? error.message
            : "Failed to load policies."}
        </p>
      )}

      {data && data.files.length === 0 && (
        <div className="text-center py-8 text-gray-500">
          <p className="text-sm">No policy files uploaded yet.</p>
          <p className="text-sm mt-1">
            Upload Markdown (.md) files to get started.
          </p>
        </div>
      )}

      {data && data.files.length > 0 && (
        <div className="overflow-hidden border border-gray-200 rounded-lg">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th
                  scope="col"
                  className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider"
                >
                  Filename
                </th>
                <th
                  scope="col"
                  className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider"
                >
                  Last Modified
                </th>
                <th
                  scope="col"
                  className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider"
                >
                  Size
                </th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {data.files.map((file) => (
                <tr key={file.key} className="hover:bg-gray-50">
                  <td className="px-4 py-3 text-sm text-gray-900">
                    {file.filename}
                  </td>
                  <td className="px-4 py-3 text-sm text-gray-500">
                    {formatDate(file.lastModified)}
                  </td>
                  <td className="px-4 py-3 text-sm text-gray-500 text-right">
                    {formatBytes(file.size)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
