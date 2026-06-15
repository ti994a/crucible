---
inclusion: fileMatch
fileMatchPattern: "**/*.tsx,**/*.css,**/frontend/**,**/components/**,**/src/ui/**"
description: "React SPA standards: browser-direct AWS access, TanStack Query polling, component structure"
---

# React Frontend Standards

## Architecture: Browser-Direct AWS Access

The React SPA calls AWS services directly — no backend API. It uses:
- `@aws-sdk/client-s3` for all file operations
- `@aws-sdk/client-ecs` for triggering Fargate tasks
- `@aws-sdk/client-bedrock` for listing available models
- `@aws-sdk/credential-providers` for Cognito-based credentials

## Tech Stack

- React 18+ with TypeScript
- Vite (build)
- TanStack Query (server state, polling)
- Tailwind CSS (styling)
- AWS SDK v3 (AWS access)

## Project Structure

```
frontend/
├── src/
│   ├── components/         # Reusable UI components
│   │   ├── FileTree.tsx
│   │   ├── ReadWritePane.tsx
│   │   ├── ProgressDashboard.tsx
│   │   ├── ModelSelector.tsx
│   │   └── Breadcrumb.tsx
│   ├── pages/              # Route-level pages
│   │   ├── ProjectList.tsx
│   │   ├── ProjectBrowser.tsx
│   │   ├── GenerationConfig.tsx
│   │   └── EvaluationConfig.tsx
│   ├── hooks/              # Custom hooks
│   │   ├── useS3Tree.ts
│   │   ├── useFileContent.ts
│   │   ├── useJobStatus.ts
│   │   └── useBedrockModels.ts
│   ├── lib/                # AWS client setup, utilities
│   │   ├── aws.ts          # Credential provider, client instances
│   │   ├── s3.ts           # S3 helper functions
│   │   └── ecs.ts          # Fargate task triggering
│   ├── types/              # TypeScript interfaces
│   └── App.tsx
├── tests/
│   ├── property/           # fast-check property tests
│   ├── integration/
│   └── e2e/                # Playwright
└── vite.config.ts
```

## Key Patterns

### AWS Client Setup

```typescript
import { S3Client } from "@aws-sdk/client-s3";
import { fromCognitoIdentityPool } from "@aws-sdk/credential-providers";

const credentials = fromCognitoIdentityPool({
  identityPoolId: import.meta.env.VITE_COGNITO_IDENTITY_POOL_ID,
  clientConfig: { region: import.meta.env.VITE_AWS_REGION },
});

export const s3Client = new S3Client({
  region: import.meta.env.VITE_AWS_REGION,
  credentials,
});
```

### Polling Job Status

```typescript
import { useQuery } from "@tanstack/react-query";

export function useJobStatus(slug: string, jobId: string) {
  return useQuery({
    queryKey: ["job-status", slug, jobId],
    queryFn: () => readJsonFromS3(`projects/${slug}/jobs/${jobId}/status.json`),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "running" ? 5000 : false;
    },
  });
}
```

### S3 File Tree

```typescript
export function useS3Tree(slug: string, prefix: string) {
  return useQuery({
    queryKey: ["s3-tree", slug, prefix],
    queryFn: () => listS3Folder(`projects/${slug}/${prefix}`),
  });
}
```

## UI Principles

- Left sidebar: S3 folder tree (expandable, selectable)
- Main area: Read/Write pane for selected file
- Top bar: breadcrumbs + project selector
- Minimal chrome — let the data speak
- JSON files: syntax-highlighted editor
- Markdown files: rendered preview with edit toggle
- Progress dashboard: table with real-time updates via polling

## Accessibility

- Semantic HTML (nav, main, aside, button)
- Keyboard navigation for file tree
- ARIA labels on icon buttons
- WCAG AA color contrast
