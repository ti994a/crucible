import { useState, useRef, useCallback } from "react";
import { useS3FileUpload } from "../hooks/useS3File";

interface FileUploadProps {
  /** The S3 folder prefix to upload files into (e.g. "projects/my-proj/policies/") */
  targetPrefix: string;
  /** Called after a successful upload */
  onUploadComplete?: () => void;
}

/**
 * File upload component supporting both drag-and-drop and a file picker button.
 * Uploads files into the specified S3 folder prefix via PutObject.
 */
export function FileUpload({ targetPrefix, onUploadComplete }: FileUploadProps) {
  const uploadMutation = useS3FileUpload();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const handleUpload = useCallback(
    async (files: FileList | File[]) => {
      const fileArray = Array.from(files);
      if (fileArray.length === 0) return;

      setUploadStatus(null);

      try {
        for (const file of fileArray) {
          const key = `${targetPrefix}${file.name}`;
          await uploadMutation.mutateAsync({ key, file });
        }
        const count = fileArray.length;
        setUploadStatus({
          type: "success",
          message: `Uploaded ${count} file${count > 1 ? "s" : ""} successfully.`,
        });
        onUploadComplete?.();
      } catch (err) {
        setUploadStatus({
          type: "error",
          message:
            err instanceof Error ? err.message : "Upload failed. Please try again.",
        });
      }
    },
    [targetPrefix, uploadMutation, onUploadComplete]
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragOver(false);

      const files = e.dataTransfer.files;
      if (files.length > 0) {
        handleUpload(files);
      }
    },
    [handleUpload]
  );

  const handleFileInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (files && files.length > 0) {
        handleUpload(files);
      }
      // Reset so the same file can be re-uploaded
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    },
    [handleUpload]
  );

  const handleBrowseClick = () => {
    fileInputRef.current?.click();
  };

  return (
    <div className="space-y-2">
      {/* Drop zone */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`
          border-2 border-dashed rounded-lg p-6 text-center transition-colors cursor-pointer
          ${isDragOver
            ? "border-blue-400 bg-blue-50"
            : "border-gray-300 bg-gray-50 hover:border-gray-400"
          }
        `}
        onClick={handleBrowseClick}
        role="button"
        tabIndex={0}
        aria-label="Upload files by dropping here or clicking to browse"
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            handleBrowseClick();
          }
        }}
      >
        <div className="flex flex-col items-center gap-2">
          <span className="text-2xl">📂</span>
          {uploadMutation.isPending ? (
            <p className="text-sm text-blue-600 font-medium">Uploading…</p>
          ) : (
            <>
              <p className="text-sm text-gray-600">
                Drag and drop files here, or{" "}
                <span className="text-blue-600 font-medium">browse</span>
              </p>
              <p className="text-xs text-gray-400">
                Files will be uploaded to the current folder
              </p>
            </>
          )}
        </div>
      </div>

      {/* Hidden file input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        onChange={handleFileInputChange}
        className="hidden"
        aria-hidden="true"
      />

      {/* Status messages */}
      {uploadStatus && (
        <div
          className={`text-sm px-3 py-2 rounded ${
            uploadStatus.type === "success"
              ? "bg-green-50 text-green-700"
              : "bg-red-50 text-red-700"
          }`}
          role="status"
          aria-live="polite"
        >
          {uploadStatus.message}
        </div>
      )}
    </div>
  );
}
