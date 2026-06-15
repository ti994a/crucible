---
inclusion: fileMatch
fileMatchPattern: "**/*.ts,**/*.tsx"
description: "TypeScript coding conventions, naming rules, zod validation, and error handling patterns"
---

# TypeScript Coding Standards

## General Principles

- Write simple, readable code. Avoid unnecessary abstractions.
- Prefer explicit types over `any`. Use `unknown` when the type is truly unknown.
- Use `interface` for object shapes, `type` for unions/intersections.
- Prefer `const` over `let`. Never use `var`.
- Use early returns to reduce nesting.

## Naming Conventions

- Files: `kebab-case.ts` (e.g., `file-tree.tsx`)
- Interfaces/Types: `PascalCase` (e.g., `ProjectConfig`)
- Variables/Functions: `camelCase` (e.g., `readJsonFromS3`)
- Constants: `UPPER_SNAKE_CASE` for true constants
- S3 keys and JSON fields: `kebab-case` (e.g., `scenario-id`, `is-compliant`)

## JSON Schema Validation

Use `zod` for runtime validation at system boundaries:

```typescript
import { z } from "zod";

const ScenarioSchema = z.object({
  "scenario-id": z.string(),
  "scenario-detail": z.string(),
  "is-compliant": z.boolean(),
  "non-compliant-reason": z.string(),
});

type Scenario = z.infer<typeof ScenarioSchema>;
```

## Error Handling

- Never swallow errors silently
- Display user-friendly error messages in the UI
- Log technical details to console in development
- Use error boundaries for React component failures
- Retry transient AWS errors (TanStack Query handles this)

## Dependencies

- AWS SDK v3 (modular imports)
- `zod` for validation
- `uuid` for ID generation
- TanStack Query for server state
- Tailwind CSS for styling
