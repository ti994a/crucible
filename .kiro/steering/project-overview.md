---
inclusion: auto
description: "Core project architecture, tech stack, S3 structure, and design principles for TruePositive"
---

# TruePositive Project Overview

## What This Project Is

TruePositive is a domain-agnostic LLM evaluation platform built on Amazon Bedrock. It answers: "Which model should I use for my specific compliance/judgment workload?"

## Architecture: Browser SPA + ECS Fargate

- **React SPA in the browser** — calls AWS directly (S3, ECS, Bedrock) via Cognito credentials
- **ECS Fargate tasks** — fire-and-forget Python containers for long-running generation/evaluation jobs (can run hours)
- **S3 is the sole data store** — no database, no backend API server
- **S3 versioning** handles all history automatically
- **Structured JSON everywhere** — human-readable, inspectable, portable

## S3 Folder Structure

```
s3://<bucket>/projects/<project-slug>/
├── project.json (metadata + model config + prompts — all in one)
├── policies/*.md (each with unique policy_id)
├── scenario-batches/
│   └── <batch-id>.json  (wrapper: {"scenarios": [...]})
├── judged-scenarios/
│   └── <batch-id>__<model-id>__<temp>__<params-hash>.json  (wrapper: {"scenarios": [...]})
└── jobs/<job-id>/status.json (progress tracking)
```

## Core Workflows

1. **Scenario Generation**: Browser triggers Fargate → reads policies from S3 → calls Bedrock → writes Scenario_Batch to S3
2. **Evaluation**: Browser triggers Fargate → reads scenario batch → calls Bedrock (parallel per model) → writes Judged_Scenario_File to S3
3. **Progress**: Fargate writes status.json every 5s → browser polls it for dashboard

## Tech Stack

- **Frontend**: React + TypeScript + Vite + TanStack Query + Tailwind CSS + AWS SDK v3
- **Compute**: Python 3.12 + boto3 + asyncio + pydantic in Docker on ECS Fargate
- **Auth**: Amazon Cognito Identity Pool
- **Storage**: Amazon S3 (versioning enabled)
- **AI**: Amazon Bedrock (Converse API)
- **Logging**: CloudWatch Logs (structured JSON)
- **Container Registry**: Amazon ECR

## Key Principles

- Keep it simple — no unnecessary abstractions
- No backend API server — browser calls AWS directly
- Fargate for long-running jobs — survives browser close
- S3 as single source of truth — one bucket, versioning on
- Structured JSON for all data — portable and inspectable

## References

- #[[file:.kiro/specs/truepositive-eval-platform/requirements.md]]
- #[[file:.kiro/specs/truepositive-eval-platform/design.md]]
