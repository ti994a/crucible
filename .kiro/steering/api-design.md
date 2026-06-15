---
inclusion: fileMatch
fileMatchPattern: "**/*api*,**/*route*,**/*handler*,**/*controller*,**/*endpoint*"
---

# API Design Standards

## RESTful Conventions

- Use resource-based URLs: `/projects/:slug/files/*path`
- HTTP verbs map to actions: GET (read), POST (create/action), PUT (update), DELETE (remove)
- Return appropriate status codes: 200 (success), 201 (created), 204 (no content), 400 (bad request), 404 (not found), 500 (server error)

## Core API Routes

```
GET    /projects                           → List all projects
POST   /projects                           → Create a project
DELETE /projects/:slug                     → Delete a project

GET    /projects/:slug/tree                → S3 folder tree
GET    /projects/:slug/files/*path         → Read file content
PUT    /projects/:slug/files/*path         → Write file content
DELETE /projects/:slug/files/*path         → Delete file
POST   /projects/:slug/upload/*path        → Upload file(s)

GET    /models                             → List available Bedrock models
GET    /models/:modelId/capabilities       → Model capabilities and params

POST   /projects/:slug/generate            → Start scenario generation job
GET    /projects/:slug/generate/:jobId     → Get generation job status

POST   /projects/:slug/evaluate            → Start evaluation run
GET    /projects/:slug/evaluate/:runId     → Get evaluation run status (for dashboard)

POST   /projects/:slug/score/:judgedFile   → Compute scores for a judged file
```

## Request/Response Shape

Always use consistent envelope for responses:

```typescript
// Success
{ "data": <payload> }

// Error
{ "error": { "code": "VALIDATION_ERROR", "message": "Human readable message" } }

// Async job started
{ "data": { "jobId": "...", "status": "running" } }
```

## Long-Running Operations

Scenario generation and evaluation are long-running. Use a job pattern:
1. POST request returns immediately with a `jobId`
2. Client polls GET `/:jobId` for status updates
3. Status includes progress metrics (completed/total/failed)
4. Final status includes result location (S3 path to output file)

## Input Validation

- Validate all request bodies with zod schemas
- Return 400 with descriptive error messages for invalid input
- Validate project slug format (kebab-case, alphanumeric + hyphens)
- Validate file paths prevent path traversal (no `..`)

## CORS and Security

- Configure CORS for the frontend origin
- No authentication in v1 (single-user/team deployment)
- Sanitize all user input before using in S3 keys
