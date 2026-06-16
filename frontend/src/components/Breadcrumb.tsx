import { extractFolderName } from "../lib/s3-helpers";

interface BreadcrumbProps {
  /** Current S3 prefix path, e.g. "projects/my-project/policies/" */
  currentPrefix: string;
  /** Called when user clicks a breadcrumb segment to navigate */
  onNavigate: (prefix: string) => void;
}

/**
 * Breadcrumb navigation showing the current location within the S3 tree.
 * Each segment is clickable to navigate to that level.
 */
export function Breadcrumb({ currentPrefix, onNavigate }: BreadcrumbProps) {
  const segments = buildBreadcrumbSegments(currentPrefix);

  return (
    <nav aria-label="S3 folder breadcrumb" className="flex items-center gap-1 text-sm text-gray-600 mb-3">
      <button
        type="button"
        onClick={() => onNavigate("")}
        className="hover:text-blue-600 hover:underline font-medium"
      >
        Root
      </button>
      {segments.map((segment) => (
        <span key={segment.prefix} className="flex items-center gap-1">
          <span aria-hidden="true" className="text-gray-400">/</span>
          <button
            type="button"
            onClick={() => onNavigate(segment.prefix)}
            className="hover:text-blue-600 hover:underline"
          >
            {segment.name}
          </button>
        </span>
      ))}
    </nav>
  );
}

interface BreadcrumbSegment {
  name: string;
  prefix: string;
}

/**
 * Builds an ordered list of breadcrumb segments from a prefix.
 * e.g., "projects/my-project/policies/" →
 *   [{ name: "projects", prefix: "projects/" },
 *    { name: "my-project", prefix: "projects/my-project/" },
 *    { name: "policies", prefix: "projects/my-project/policies/" }]
 */
function buildBreadcrumbSegments(prefix: string): BreadcrumbSegment[] {
  if (!prefix) return [];

  const parts = prefix.split("/").filter(Boolean);
  const segments: BreadcrumbSegment[] = [];
  let accumulated = "";

  for (const part of parts) {
    accumulated += part + "/";
    segments.push({ name: extractFolderName(accumulated), prefix: accumulated });
  }

  return segments;
}
