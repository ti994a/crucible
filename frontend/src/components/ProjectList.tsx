import { useState } from "react";
import { useProjects, useDeleteProject } from "../hooks/useProjects";
import { CreateProjectDialog } from "./CreateProjectDialog";

export function ProjectList() {
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [deletingSlug, setDeletingSlug] = useState<string | null>(null);
  const { data: projects, isLoading, isError, error } = useProjects();
  const deleteProject = useDeleteProject();

  function handleDelete(slug: string) {
    const confirmed = window.confirm(
      `Are you sure you want to delete project "${slug}"? This will permanently remove all project data including policies, scenario batches, and judged scenarios.`
    );
    if (!confirmed) return;

    setDeletingSlug(slug);
    deleteProject.mutate(slug, {
      onSettled: () => setDeletingSlug(null),
    });
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-lg font-semibold text-gray-900">Projects</h2>
        <button
          onClick={() => setShowCreateDialog(true)}
          className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700"
        >
          New Project
        </button>
      </div>

      {isLoading && (
        <p className="text-gray-500 text-sm">Loading projects...</p>
      )}

      {isError && (
        <p className="text-red-600 text-sm" role="alert">
          {error instanceof Error
            ? error.message
            : "Failed to load projects."}
        </p>
      )}

      {projects && projects.length === 0 && (
        <div className="text-center py-12 text-gray-500">
          <p className="text-sm">No projects yet.</p>
          <p className="text-sm mt-1">
            Create your first project to get started.
          </p>
        </div>
      )}

      {projects && projects.length > 0 && (
        <div className="grid gap-4">
          {projects.map((project) => (
            <div
              key={project.slug}
              className="bg-white border border-gray-200 rounded-lg p-4 shadow-sm hover:shadow-md transition-shadow"
            >
              <div className="flex items-start justify-between">
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-medium text-gray-900 truncate">
                    {project.name}
                  </h3>
                  {project.description && (
                    <p className="mt-1 text-sm text-gray-600 line-clamp-2">
                      {project.description}
                    </p>
                  )}
                  <p className="mt-2 text-xs text-gray-400">
                    Created{" "}
                    {new Date(project.createdAt).toLocaleDateString(undefined, {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    })}
                  </p>
                </div>
                <button
                  onClick={() => handleDelete(project.slug)}
                  disabled={deletingSlug === project.slug}
                  className="ml-4 px-3 py-1 text-xs font-medium text-red-600 border border-red-200 rounded hover:bg-red-50 disabled:opacity-50"
                  aria-label={`Delete project ${project.name}`}
                >
                  {deletingSlug === project.slug ? "Deleting..." : "Delete"}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <CreateProjectDialog
        open={showCreateDialog}
        onClose={() => setShowCreateDialog(false)}
      />
    </div>
  );
}
