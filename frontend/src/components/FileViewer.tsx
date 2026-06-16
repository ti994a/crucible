import { useState, useEffect } from "react";
import {
  useS3FileContent,
  useS3FileSave,
  useS3FileDelete,
} from "../hooks/useS3File";
import type { S3FileInfo } from "../lib/s3-helpers";

interface FileViewerProps {
  /** The currently selected file to display */
  file: S3FileInfo | null;
  /** Called when the file is deleted (so parent can clear selection) */
  onFileDeleted?: () => void;
}

/**
 * Read/write pane that displays selected file content from S3.
 * Supports viewing, inline editing with save, and deletion with confirmation.
 */
export function FileViewer({ file, onFileDeleted }: FileViewerProps) {
  const { data: content, isLoading, error } = useS3FileContent(file?.key ?? null);
  const saveMutation = useS3FileSave();
  const deleteMutation = useS3FileDelete();

  const [isEditing, setIsEditing] = useState(false);
  const [editContent, setEditContent] = useState("");
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  // Reset edit state when file changes
  useEffect(() => {
    setIsEditing(false);
    setEditContent("");
    setShowDeleteConfirm(false);
  }, [file?.key]);

  // Sync content into edit buffer when entering edit mode
  useEffect(() => {
    if (isEditing && content !== undefined) {
      setEditContent(content);
    }
  }, [isEditing, content]);

  if (!file) {
    return (
      <div className="flex items-center justify-center h-full text-gray-400 text-sm">
        Select a file to view its contents
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-full text-gray-500 text-sm">
        Loading file…
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-4 text-red-600 text-sm">
        <p className="font-medium">Failed to load file</p>
        <p className="mt-1 text-red-500">
          {error instanceof Error ? error.message : "Unknown error"}
        </p>
      </div>
    );
  }

  const handleStartEdit = () => {
    setIsEditing(true);
    setEditContent(content ?? "");
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
    setEditContent("");
  };

  const handleSave = () => {
    saveMutation.mutate(
      { key: file.key, content: editContent },
      {
        onSuccess: () => {
          setIsEditing(false);
        },
      }
    );
  };

  const handleDelete = () => {
    deleteMutation.mutate(file.key, {
      onSuccess: () => {
        setShowDeleteConfirm(false);
        onFileDeleted?.();
      },
    });
  };

  return (
    <div className="flex flex-col h-full">
      {/* Header toolbar */}
      <div className="flex items-center justify-between px-4 py-2 border-b border-gray-200 bg-gray-50">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-gray-400">📄</span>
          <span className="text-sm font-medium text-gray-800 truncate">
            {file.filename}
          </span>
          <span className="text-xs text-gray-400">
            ({formatFileSize(file.size)})
          </span>
        </div>

        <div className="flex items-center gap-2">
          {!isEditing && (
            <>
              <button
                type="button"
                onClick={handleStartEdit}
                className="px-3 py-1 text-xs font-medium text-blue-700 bg-blue-50 rounded hover:bg-blue-100 transition-colors"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(true)}
                className="px-3 py-1 text-xs font-medium text-red-700 bg-red-50 rounded hover:bg-red-100 transition-colors"
              >
                Delete
              </button>
            </>
          )}
          {isEditing && (
            <>
              <button
                type="button"
                onClick={handleSave}
                disabled={saveMutation.isPending}
                className="px-3 py-1 text-xs font-medium text-white bg-blue-600 rounded hover:bg-blue-700 disabled:opacity-50 transition-colors"
              >
                {saveMutation.isPending ? "Saving…" : "Save"}
              </button>
              <button
                type="button"
                onClick={handleCancelEdit}
                disabled={saveMutation.isPending}
                className="px-3 py-1 text-xs font-medium text-gray-700 bg-gray-200 rounded hover:bg-gray-300 disabled:opacity-50 transition-colors"
              >
                Cancel
              </button>
            </>
          )}
        </div>
      </div>

      {/* Delete confirmation */}
      {showDeleteConfirm && (
        <div className="px-4 py-3 bg-red-50 border-b border-red-200">
          <p className="text-sm text-red-800">
            Are you sure you want to delete <strong>{file.filename}</strong>? This action cannot be undone.
          </p>
          <div className="flex gap-2 mt-2">
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleteMutation.isPending}
              className="px-3 py-1 text-xs font-medium text-white bg-red-600 rounded hover:bg-red-700 disabled:opacity-50 transition-colors"
            >
              {deleteMutation.isPending ? "Deleting…" : "Confirm Delete"}
            </button>
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(false)}
              disabled={deleteMutation.isPending}
              className="px-3 py-1 text-xs font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50 disabled:opacity-50 transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Save error */}
      {saveMutation.isError && (
        <div className="px-4 py-2 bg-red-50 border-b border-red-200 text-sm text-red-700">
          Failed to save: {saveMutation.error instanceof Error ? saveMutation.error.message : "Unknown error"}
        </div>
      )}

      {/* Delete error */}
      {deleteMutation.isError && (
        <div className="px-4 py-2 bg-red-50 border-b border-red-200 text-sm text-red-700">
          Failed to delete: {deleteMutation.error instanceof Error ? deleteMutation.error.message : "Unknown error"}
        </div>
      )}

      {/* Content area */}
      <div className="flex-1 overflow-auto">
        {isEditing ? (
          <textarea
            value={editContent}
            onChange={(e) => setEditContent(e.target.value)}
            className="w-full h-full p-4 font-mono text-sm text-gray-800 bg-white border-none resize-none focus:outline-none"
            aria-label={`Editing ${file.filename}`}
            spellCheck={false}
          />
        ) : (
          <pre className="p-4 font-mono text-sm text-gray-800 whitespace-pre-wrap break-words">
            {content}
          </pre>
        )}
      </div>
    </div>
  );
}

/**
 * Formats bytes into human-readable size.
 */
function formatFileSize(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1
  );
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}
