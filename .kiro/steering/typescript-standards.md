---
inclusion: fileMatch
fileMatchPattern: "**/*.ts,**/*.tsx"
---

# TypeScript Coding Standards

## General Principles

- Write simple, readable code. Avoid unnecessary abstractions.
- Prefer explicit types over `any`. Use `unknown` when the type is truly unknown.
- Use `interface` for object shapes, `type` for unions/intersections/mapped types.
- Prefer `const` over `let`. Never use `var`.
- Use early returns to reduce nesting.

## Project Structure

```
src/
├── api/              # API route handlers
├── services/         # Business logic (generator, evaluator, scorer)
├── lib/              # Shared utilities (s3, bedrock clients, validation)
├── types/            # Shared type definitions
└── ui/               # React frontend (if monorepo)
```

## Async Patterns

- Always use `async/await` over raw promises
- Use `Promise.allSettled` for parallel operations where partial failure is acceptable
- Use a concurrency limiter (p-limit or custom semaphore) for batch operations

```typescript
import pLimit from "p-limit";

const limit = pLimit(5); // 5 concurrent operations
const results = await Promise.allSettled(
  scenarios.map(s => limit(() => invokeModel(s)))
);
```

## Error Handling

- Define domain-specific error classes
- Never swallow errors silently — always log or propagate
- Use structured error responses with consistent shape

```typescript
class ScenarioValidationError extends Error {
  constructor(public readonly scenarioId: string, message: string) {
    super(`Scenario ${scenarioId}: ${message}`);
    this.name = "ScenarioValidationError";
  }
}
```

## JSON Schema Validation

- Use `zod` for runtime schema validation of JSON files read from S3
- Define schemas alongside type definitions
- Validate at system boundaries (reading from S3, receiving API requests)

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

## Naming Conventions

- Files: `kebab-case.ts` (e.g., `scenario-generator.ts`)
- Interfaces/Types: `PascalCase` (e.g., `ScenarioSchema`)
- Variables/Functions: `camelCase` (e.g., `generateScenarios`)
- Constants: `UPPER_SNAKE_CASE` for true constants, `camelCase` for configuration objects
- S3 keys and JSON field names: `kebab-case` (e.g., `scenario-id`, `is-compliant`)

## Testing

- Use Jest or Vitest for unit tests
- Test file co-located: `foo.ts` → `foo.test.ts`
- Mock S3 and Bedrock clients in unit tests
- Use integration tests for the full S3 → Bedrock → S3 workflow

## Dependencies

- Prefer well-maintained, minimal dependencies
- AWS SDK v3 (modular imports, not the monolithic v2)
- `zod` for validation
- `uuid` for ID generation
- `p-limit` for concurrency control
