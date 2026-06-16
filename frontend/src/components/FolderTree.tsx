import { useState } from "react";
import { useS3Tree } from "../hooks/useS3Tree";
import { extractFolderName, type S3FileInfo } from "../lib/s3-helpers";

interface FolderTreeProps {
  /** The root prefix to display (e.g. "projects/" or "") */
  rootPrefix: string;
  /** Called when user selects a file */
  onFileSelect?: (file: S3FileInfo) => void;
  /** Called when user navigates to a folder */
  onFolderNavigate?: (prefix: string) => void;
}

/**
 * Renders an expandable/collapsible tree of S3 folders and files.
 * Subfolders are lazy-loaded on expand using the useS3Tree hook.
 */
export function FolderTree({ rootPrefix, onFileSelect, onFolderNavigate }: FolderTreeProps) {
  const { data, isLoading, error } = useS3Tree(rootPrefix);

  if (isLoading) {
    return <div className="text-sm text-gray-500 py-1 pl-2">Loading…</div>;
  }

  if (error) {
    return (
      <div className="text-sm text-red-600 py-1 pl-2">
        Error loading folder contents
      </div>
    );
  }

  if (!data) return null;

  const hasContent = data.folders.length > 0 || data.files.length > 0;

  if (!hasContent) {
    return <div className="text-sm text-gray-400 py-1 pl-4">Empty folder</div>;
  }

  return (
    <ul role="tree" className="text-sm" aria-label="S3 folder tree">
      {data.folders.map((folderPrefix) => (
        <FolderNode
          key={folderPrefix}
          prefix={folderPrefix}
          onFileSelect={onFileSelect}
          onFolderNavigate={onFolderNavigate}
        />
      ))}
      {data.files.map((file) => (
        <FileNode
          key={file.key}
          file={file}
          onFileSelect={onFileSelect}
        />
      ))}
    </ul>
  );
}

interface FolderNodeProps {
  prefix: string;
  onFileSelect?: (file: S3FileInfo) => void;
  onFolderNavigate?: (prefix: string) => void;
}

/**
 * A single folder node that expands/collapses on click.
 * Child contents are lazy-loaded only when expanded.
 */
function FolderNode({ prefix, onFileSelect, onFolderNavigate }: FolderNodeProps) {
  const [expanded, setExpanded] = useState(false);
  const name = extractFolderName(prefix);

  const handleToggle = () => {
    setExpanded((prev) => !prev);
  };

  const handleNavigate = () => {
    onFolderNavigate?.(prefix);
  };

  return (
    <li role="treeitem" aria-expanded={expanded} className="py-0.5">
      <div className="flex items-center gap-1 group">
        <button
          type="button"
          onClick={handleToggle}
          className="flex items-center gap-1 hover:text-blue-600 font-medium text-gray-800"
          aria-label={expanded ? `Collapse ${name}` : `Expand ${name}`}
        >
          <span className="w-4 text-center text-gray-400">
            {expanded ? "▾" : "▸"}
          </span>
          <span className="text-yellow-600">📁</span>
          <span>{name}</span>
        </button>
        <button
          type="button"
          onClick={handleNavigate}
          className="text-xs text-gray-400 hover:text-blue-600 ml-1 opacity-0 group-hover:opacity-100 transition-opacity"
          aria-label={`Navigate to ${name}`}
        >
          →
        </button>
      </div>
      {expanded && (
        <div className="pl-4 border-l border-gray-200 ml-2 mt-0.5">
          <FolderTree
            rootPrefix={prefix}
            onFileSelect={onFileSelect}
            onFolderNavigate={onFolderNavigate}
          />
        </div>
      )}
    </li>
  );
}

interface FileNodeProps {
  file: S3FileInfo;
  onFileSelect?: (file: S3FileInfo) => void;
}

/**
 * A single file node displaying filename, lastModified, and size.
 */
function FileNode({ file, onFileSelect }: FileNodeProps) {
  return (
    <li role="treeitem" className="py-0.5">
      <button
        type="button"
        onClick={() => onFileSelect?.(file)}
        className="flex items-center gap-2 w-full text-left hover:bg-gray-100 rounded px-1 py-0.5 group"
      >
        <span className="text-gray-400">📄</span>
        <span className="text-gray-800 group-hover:text-blue-600 truncate">
          {file.filename}
        </span>
        <span className="text-xs text-gray-400 ml-auto whitespace-nowrap">
          {formatFileSize(file.size)}
        </span>
        <span className="text-xs text-gray-400 whitespace-nowrap">
          {formatDate(file.lastModified)}
        </span>
      </button>
    </li>
  );
}

/**
 * Formats bytes into a human-readable size string.
 */
function formatFileSize(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

/**
 * Formats an ISO date string into a short display format.
 */
function formatDate(isoDate: string): string {
  if (!isoDate) return "";
  try {
    const date = new Date(isoDate);
    return date.toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "";
  }
}
