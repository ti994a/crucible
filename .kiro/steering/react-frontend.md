---
inclusion: fileMatch
fileMatchPattern: "**/*.tsx,**/*.css,**/ui/**,**/frontend/**,**/components/**"
---

# React Frontend Standards

## Framework and Tooling

- React 18+ with TypeScript
- Vite for build tooling
- React Router for routing
- TanStack Query (React Query) for server state management
- Tailwind CSS for styling (utility-first, no custom CSS unless necessary)

## Component Structure

```
src/ui/
├── components/          # Shared/reusable components
│   ├── FileTree.tsx
│   ├── ReadWritePane.tsx
│   ├── Breadcrumb.tsx
│   └── ProgressBar.tsx
├── pages/               # Route-level components
│   ├── ProjectList.tsx
│   ├── ProjectBrowser.tsx
│   ├── GenerationConfig.tsx
│   └── EvaluationDashboard.tsx
├── hooks/               # Custom hooks
│   ├── useProjects.ts
│   ├── useS3Tree.ts
│   └── useEvaluationStatus.ts
├── api/                 # API client functions
│   └── client.ts
└── types/               # Frontend-specific types
```

## Key UI Components

### S3 Folder Tree
- Renders the project folder structure as an expandable tree
- Lazy-loads children on expand (calls `/projects/:slug/tree`)
- Highlights selected file
- Supports right-click context menu (delete, rename)

### Read/Write Pane
- Displays selected file content
- JSON files: syntax-highlighted editor with formatting
- Markdown files: rendered preview with edit toggle
- Save button writes back to S3 via PUT

### Progress Dashboard
- Polls evaluation status every 3-5 seconds
- Table layout: one row per Evaluation_Job
- Columns: Model, Completed, Remaining, Failures, Elapsed Time
- Auto-stops polling when all jobs complete

## State Management

- Use TanStack Query for all server data (projects, files, status)
- Invalidate queries on mutations (file save, project create/delete)
- Use polling interval for long-running job status:

```typescript
const { data } = useQuery({
  queryKey: ["evaluation", runId],
  queryFn: () => fetchEvaluationStatus(slug, runId),
  refetchInterval: (data) => data?.status === "running" ? 3000 : false,
});
```

## Form Handling

- Use controlled components for form inputs
- Validate on submit (not on every keystroke)
- Show inline validation errors below fields
- Disable submit button while async operation in progress

## Layout

- Left sidebar: S3 folder tree (resizable)
- Main content area: Read/Write pane or page content
- Top bar: breadcrumb navigation + project selector
- Keep it minimal — no excessive chrome or decoration

## Accessibility

- Use semantic HTML (nav, main, aside, button — not div for everything)
- All interactive elements keyboard-accessible
- ARIA labels on icon-only buttons
- Color contrast meets WCAG AA
