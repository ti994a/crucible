# Design Document: TruePositive Eval Platform

## Overview

TruePositive is a domain-agnostic LLM evaluation platform that enables teams to empirically compare Amazon Bedrock models for structured judgment tasks. The platform takes structured policy/requirements files as input, generates complexity-stratified evaluation scenarios with embedded ground truth labels, runs them against configurable model combinations, and produces cost/accuracy/latency data for informed model selection.

### Architecture Decision: Browser SPA + ECS Fargate

The architecture separates concerns into two runtime environments:

1. **React SPA (Browser)** — A single-page application that calls AWS services directly using temporary credentials from Amazon Cognito. Handles all interactive operations: browsing S3, editing configurations, triggering jobs, and monitoring progress.

2. **ECS Fargate Task (Server-side compute)** — A Python container for long-running evaluation and generation jobs that can take hours and must survive browser close. Fire-and-forget execution with progress reporting via S3.

**Key rationale:**
- No backend API server needed — the browser talks directly to AWS services
- Fargate tasks are fire-and-forget: the browser triggers them and polls S3 for progress
- S3 is the sole data store — all project data lives in versioned S3 objects
- Cognito provides temporary AWS credentials to the browser without a custom auth server
- This architecture minimizes operational overhead while supporting hours-long evaluation runs

### Known Limitations

- **Single-user/single-team**: The current design uses a Cognito Identity Pool without a User Pool. There is no concept of per-user ownership, access control, or multi-tenancy. All users with valid Cognito credentials can access all projects. Multi-user authorization is deferred to a future iteration.

## Architecture

### High-Level System Diagram

```mermaid
graph TB
    subgraph Browser["Browser (React SPA)"]
        UI[React + TypeScript + Vite]
        TQ[TanStack Query]
        SDK[AWS SDK v3]
    end

    subgraph AWS["AWS Cloud"]
        subgraph Auth["Authentication"]
            Cognito[Cognito Identity Pool]
        end

        subgraph Storage["Storage"]
            S3[S3 Bucket<br/>versioning enabled]
        end

        subgraph Compute["Compute"]
            ECS[ECS Cluster<br/>Fargate]
            ECR[ECR Repository]
        end

        subgraph AI["AI Services"]
            Bedrock[Amazon Bedrock<br/>Converse API]
        end

        subgraph Analytics["Analytics"]
            Glue[AWS Glue Crawler]
            Athena[Amazon Athena]
            QS[Amazon QuickSight]
        end

        subgraph Observability["Observability"]
            CW[CloudWatch Logs]
        end
    end

    UI --> TQ
    TQ --> SDK
    SDK --> Cognito
    SDK --> S3
    SDK --> ECS
    SDK --> Bedrock

    ECS --> S3
    ECS --> Bedrock
    ECS --> CW
    ECR --> ECS

    S3 --> Glue
    Glue --> Athena
    Athena --> QS
```

### Data Flow Overview

```mermaid
sequenceDiagram
    participant User as Browser SPA
    participant Cognito as Cognito
    participant S3 as S3
    participant ECS as ECS Fargate
    participant Bedrock as Bedrock

    User->>Cognito: Get temporary credentials
    Cognito-->>User: AWS credentials (scoped)

    Note over User,S3: Interactive Operations
    User->>S3: Browse folders, read/write files
    User->>S3: Upload policies, edit project.json

    Note over User,ECS: Job Execution (ECS RunTask from browser)
    User->>ECS: RunTask (generation or evaluation)
    ECS->>S3: Read policies + config
    ECS->>Bedrock: Call Converse API (parallel)
    ECS->>S3: Write status.json (every 5s)
    ECS->>S3: Write output files
    User->>S3: Poll status.json (dashboard)
```

## Components and Interfaces

### 1. Browser SPA (React + TypeScript)

**Responsibilities:**
- Authentication via Cognito Identity Pool
- S3 folder tree navigation and file read/write
- Project creation and management
- Model configuration UI (Generation LLM, Judgment LLMs, per-model params)
- Prompt authoring (generation prompt, judgment prompt)
- Triggering ECS Fargate tasks directly via ECS RunTask API
- Polling S3 for job progress and rendering the Progress Dashboard
- Listing available Bedrock models

**Tech Stack:**
- React 18+ with TypeScript
- Vite (build tool)
- TanStack Query (server state / polling)
- Tailwind CSS (styling)
- AWS SDK v3 for JavaScript (`@aws-sdk/client-s3`, `@aws-sdk/client-ecs`, `@aws-sdk/client-bedrock`)
- `@aws-sdk/client-cognito-identity` for credential retrieval

**Build-Time Environment Variables:**
| Variable | Purpose |
|----------|---------|
| `VITE_S3_BUCKET` | S3 bucket name for all project data |
| `VITE_ECS_CLUSTER` | ECS cluster ARN for RunTask calls |
| `VITE_TASK_DEFINITION` | ECS task definition ARN |
| `VITE_SUBNETS` | Comma-separated subnet IDs for Fargate networking |
| `VITE_SECURITY_GROUPS` | Comma-separated security group IDs |
| `VITE_COGNITO_IDENTITY_POOL_ID` | Cognito Identity Pool ID |
| `VITE_AWS_REGION` | AWS region |

**ECS RunTask Invocation (from browser):**

The browser calls ECS RunTask directly using the Cognito-issued credentials. Subnet and security group details are provided to the frontend as build-time environment variables (`VITE_SUBNETS`, `VITE_SECURITY_GROUPS`).

```typescript
import { ECSClient, RunTaskCommand } from "@aws-sdk/client-ecs";

const ecs = new ECSClient({ region: import.meta.env.VITE_AWS_REGION, credentials });

await ecs.send(new RunTaskCommand({
  cluster: import.meta.env.VITE_ECS_CLUSTER,
  taskDefinition: import.meta.env.VITE_TASK_DEFINITION,
  launchType: "FARGATE",
  networkConfiguration: {
    awsvpcConfiguration: {
      subnets: import.meta.env.VITE_SUBNETS.split(","),
      securityGroups: import.meta.env.VITE_SECURITY_GROUPS.split(","),
      assignPublicIp: "ENABLED",
    },
  },
  overrides: {
    containerOverrides: [{
      name: "evaluator",
      environment: [
        { name: "JOB_TYPE", value: "evaluate" },
        { name: "PROJECT_SLUG", value: projectSlug },
        { name: "JOB_ID", value: jobId },
        { name: "BATCH_ID", value: batchId },
        { name: "S3_BUCKET", value: import.meta.env.VITE_S3_BUCKET },
      ],
    }],
  },
}));
```

**Key SDK Interfaces:**
- `S3Client` — ListObjectsV2, GetObject, PutObject, DeleteObject
- `ECSClient` — RunTask (to launch Fargate tasks)
- `BedrockClient` — ListFoundationModels (to populate model selector)

### 2. Fargate Task (Python Container)

**Responsibilities:**
- Scenario generation: read policies from S3, call Bedrock, write Scenario_Batch to S3
- Evaluation execution: read scenario batch + judgment prompt, call Bedrock in parallel per model, write Judged_Scenario_File to S3
- Progress reporting: write `status.json` to S3 every 5 seconds
- Structured logging to CloudWatch

**Tech Stack:**
- Python 3.12
- boto3 (AWS SDK)
- asyncio + aioboto3 (for parallel Bedrock calls)
- pydantic (data validation)
- Docker (container image pushed to ECR)

**Key Interfaces:**
- `bedrock-runtime` — Converse API
- `s3` — GetObject, PutObject
- CloudWatch Logs via awslogs Docker driver

**Task Types:**
| Task Type | Input | Output |
|-----------|-------|--------|
| `generate` | policies/, project.json (generation prompt, model config) | scenario-batches/\<batch-id\>.json |
| `evaluate` | scenario-batches/\<batch-id\>.json, project.json (judgment prompt, model config) | judged-scenarios/\<batch-id\>__\<model-id\>__\<temp\>__\<params-hash\>.json |

### 3. Authentication (Cognito Identity Pool)

**Responsibilities:**
- Issue temporary AWS credentials to browser users
- Scope credentials to allow S3 access to the eval bucket, ECS RunTask, Bedrock ListFoundationModels

**Configuration:**
- Identity Pool (not User Pool — single-user limitation; multi-user auth deferred)
- Authenticated role with IAM policy scoped to the evaluation S3 bucket, ECS cluster, and Bedrock

## Data Models

### S3 Folder Structure

```
s3://<bucket>/projects/<project-slug>/
├── project.json                         # Single config file (metadata + prompts + model config)
├── policies/                            # Uploaded Markdown policy files
│   ├── <filename>.md
│   └── ...
├── scenario-batches/                    # Generated scenario batches
│   └── <batch-id>.json                  # Wrapper: {"scenarios": [...]}
├── judged-scenarios/                    # Evaluation results
│   └── <batch-id>__<model-id>__<temp>__<params-hash>.json  # Wrapper: {"scenarios": [...]}
└── jobs/                                # Active and completed job status
    └── <job-id>/
        └── status.json                  # Progress tracking file
```

**Important:** There are no `.meta.json` files. Batch configuration is captured in `project.json` (versioned by S3). S3 versioning provides the audit trail for configuration changes.

### Core TypeScript Types (Browser SPA)

```typescript
// project.json schema
interface ProjectConfig {
  name: string;
  slug: string;
  description: string;
  createdAt: string; // ISO 8601
  generationPrompt: string;
  judgmentPrompt: string;
  modelConfig: ModelConfig;
  batchConfigs: Record<string, BatchConfiguration>; // keyed by batch-id
}

interface ModelConfig {
  generationLlm: GenerationLlmConfig;
  judgmentLlms: JudgmentLlmConfig[];
}

interface GenerationLlmConfig {
  modelId: string;
  params: InferenceParams;
}

interface JudgmentLlmConfig {
  modelId: string;
  inferenceParams: InferenceParams;
  modelSpecificParams: Record<string, unknown>; // e.g., { deepReasoning: true }
}

interface InferenceParams {
  temperature?: number;
  maxTokens?: number;
  topP?: number;
}

// Scenario schema — wrapper format: {"scenarios": [...]}
interface ScenarioBatchFile {
  scenarios: Scenario[];
}

interface Scenario {
  "scenario-id": string;
  "scenario-detail": string;
  "is-compliant": boolean;
  "non-compliant-reason": string;
}

// Judged scenario schema — wrapper format: {"scenarios": [...]}
interface JudgedScenarioFile {
  scenarios: JudgedScenario[];
}

interface JudgedScenario extends Scenario {
  "judged-status": "success" | "failed";
  "judged-compliant": boolean | null;          // null when judged-status is "failed"
  "judged-compliant-reason": string | null;    // null when judged-status is "failed"
  "llm-judge-input-tokens": number;
  "llm-judge-output-tokens": number;
  "llm-judge-total-tokens": number;
  "llm-judge-latency-ms": number;
  "judged-dtm": string; // ISO 8601
  "llm-judge": string;
  "llm-judge-temp": number;
  "llm-judge-params": Record<string, unknown>;
}

interface BatchConfiguration {
  policiesPerScenario: number;
  scenarioLength: "short" | "medium" | "long";
  batchSize: number;
  compliantRatio: number; // 0.0 to 1.0
  generationLlm: string; // model ID used for generation
  generationPrompt: string; // snapshot of prompt at generation time
}

// Job status (polled from S3)
interface JobStatus {
  jobId: string;
  jobType: "generate" | "evaluate";
  projectSlug: string;
  startedAt: string; // ISO 8601
  status: "running" | "completed" | "failed";
  totalScenarios: number;
  completedScenarios: number;
  failedScenarios: number;
  elapsedSeconds: number;
  // Evaluation-specific
  models?: ModelJobProgress[];
  error?: string;
}

interface ModelJobProgress {
  modelId: string;
  completed: number;
  failed: number;
  total: number;
}

// S3 file listing metadata (from ListObjectsV2 response)
interface S3FileInfo {
  key: string;
  filename: string;       // extracted from key
  lastModified: string;   // ISO 8601
  size: number;           // bytes
}
```

### Core Python Types (Fargate Task)

```python
from pydantic import BaseModel, Field, model_validator
from typing import Optional
from datetime import datetime


class InferenceParams(BaseModel):
    temperature: Optional[float] = None
    max_tokens: Optional[int] = None
    top_p: Optional[float] = None


class GenerationLlmConfig(BaseModel):
    model_id: str = Field(alias="modelId")
    params: InferenceParams


class JudgmentLlmConfig(BaseModel):
    model_id: str = Field(alias="modelId")
    inference_params: InferenceParams = Field(alias="inferenceParams")
    model_specific_params: dict = Field(default_factory=dict, alias="modelSpecificParams")


class ModelConfig(BaseModel):
    generation_llm: GenerationLlmConfig = Field(alias="generationLlm")
    judgment_llms: list[JudgmentLlmConfig] = Field(alias="judgmentLlms")


class ProjectConfig(BaseModel):
    name: str
    slug: str
    description: str
    created_at: str = Field(alias="createdAt")
    generation_prompt: str = Field(alias="generationPrompt")
    judgment_prompt: str = Field(alias="judgmentPrompt")
    model_config: ModelConfig = Field(alias="modelConfig")
    batch_configs: dict = Field(default_factory=dict, alias="batchConfigs")


class Scenario(BaseModel):
    scenario_id: str = Field(alias="scenario-id")
    scenario_detail: str = Field(alias="scenario-detail")
    is_compliant: bool = Field(alias="is-compliant")
    non_compliant_reason: str = Field(alias="non-compliant-reason")

    @model_validator(mode="after")
    def check_reason_consistency(self):
        if self.is_compliant and self.non_compliant_reason != "":
            raise ValueError("Compliant scenario must have empty non-compliant-reason")
        if not self.is_compliant and self.non_compliant_reason == "":
            raise ValueError("Non-compliant scenario must have non-empty reason")
        return self


class ScenarioBatchFile(BaseModel):
    """Wrapper: {"scenarios": [...]}"""
    scenarios: list[Scenario]


class JudgedScenario(Scenario):
    judged_status: str = Field(alias="judged-status")  # "success" | "failed"
    judged_compliant: Optional[bool] = Field(alias="judged-compliant")
    judged_compliant_reason: Optional[str] = Field(alias="judged-compliant-reason")
    llm_judge_input_tokens: int = Field(alias="llm-judge-input-tokens")
    llm_judge_output_tokens: int = Field(alias="llm-judge-output-tokens")
    llm_judge_total_tokens: int = Field(alias="llm-judge-total-tokens")
    llm_judge_latency_ms: int = Field(alias="llm-judge-latency-ms")
    judged_dtm: str = Field(alias="judged-dtm")
    llm_judge: str = Field(alias="llm-judge")
    llm_judge_temp: float = Field(alias="llm-judge-temp")
    llm_judge_params: dict = Field(default_factory=dict, alias="llm-judge-params")

    @model_validator(mode="after")
    def check_status_consistency(self):
        if self.judged_status == "failed":
            if self.judged_compliant is not None:
                raise ValueError("judged-compliant must be null when judged-status is 'failed'")
            if self.judged_compliant_reason is not None:
                raise ValueError("judged-compliant-reason must be null when judged-status is 'failed'")
        elif self.judged_status == "success":
            if self.judged_compliant is None:
                raise ValueError("judged-compliant must not be null when judged-status is 'success'")
            if self.judged_compliant_reason is None:
                raise ValueError("judged-compliant-reason must not be null when judged-status is 'success'")
        else:
            raise ValueError(f"judged-status must be 'success' or 'failed', got '{self.judged_status}'")
        return self

    @model_validator(mode="after")
    def check_token_sum(self):
        if self.llm_judge_total_tokens != self.llm_judge_input_tokens + self.llm_judge_output_tokens:
            raise ValueError("llm-judge-total-tokens must equal input + output tokens")
        return self


class JudgedScenarioFile(BaseModel):
    """Wrapper: {"scenarios": [...]}"""
    scenarios: list[JudgedScenario]


class BatchConfiguration(BaseModel):
    policies_per_scenario: int = Field(alias="policiesPerScenario")
    scenario_length: str = Field(alias="scenarioLength")
    batch_size: int = Field(alias="batchSize")
    compliant_ratio: float = Field(alias="compliantRatio")
    generation_llm: str = Field(alias="generationLlm")
    generation_prompt: str = Field(alias="generationPrompt")


class JobStatus(BaseModel):
    job_id: str = Field(alias="jobId")
    job_type: str = Field(alias="jobType")  # "generate" | "evaluate"
    project_slug: str = Field(alias="projectSlug")
    started_at: str = Field(alias="startedAt")
    status: str  # "running" | "completed" | "failed"
    total_scenarios: int = Field(alias="totalScenarios")
    completed_scenarios: int = Field(alias="completedScenarios")
    failed_scenarios: int = Field(alias="failedScenarios")
    elapsed_seconds: float = Field(alias="elapsedSeconds")
    models: list[dict] | None = None
    error: str | None = None
```

### Example Data

**Scenario_Batch file (`scenario-batches/<batch-id>.json`):**
```json
{
  "scenarios": [
    {
      "scenario-id": "scn-001",
      "scenario-detail": "Acme Corp maintains a physical access control system... Policies Referenced: policy_PE-11.2, policy_IA-4.8",
      "is-compliant": false,
      "non-compliant-reason": "The scenario violates policy_PE-11.2 because the facility lacks emergency lighting backup as required by section 3.2.1."
    },
    {
      "scenario-id": "scn-002",
      "scenario-detail": "GlobalTech Industries operates a data center with redundant power systems... Policies Referenced: policy_PE-11.2",
      "is-compliant": true,
      "non-compliant-reason": ""
    }
  ]
}
```

**Judged_Scenario_File (`judged-scenarios/<batch-id>__<model-id>__<temp>__<params-hash>.json`):**
```json
{
  "scenarios": [
    {
      "scenario-id": "scn-001",
      "scenario-detail": "Acme Corp maintains a physical access control system... Policies Referenced: policy_PE-11.2, policy_IA-4.8",
      "is-compliant": false,
      "non-compliant-reason": "The scenario violates policy_PE-11.2 because the facility lacks emergency lighting backup.",
      "judged-status": "success",
      "judged-compliant": false,
      "judged-compliant-reason": "Non-compliant: policy_PE-11.2 requires emergency lighting backup which is absent.",
      "llm-judge-input-tokens": 1523,
      "llm-judge-output-tokens": 287,
      "llm-judge-total-tokens": 1810,
      "llm-judge-latency-ms": 2341,
      "judged-dtm": "2024-01-15T10:05:23.412Z",
      "llm-judge": "anthropic.claude-3-sonnet-20240229-v1:0",
      "llm-judge-temp": 0.0,
      "llm-judge-params": {}
    },
    {
      "scenario-id": "scn-002",
      "scenario-detail": "GlobalTech Industries operates a data center...",
      "is-compliant": true,
      "non-compliant-reason": "",
      "judged-status": "failed",
      "judged-compliant": null,
      "judged-compliant-reason": null,
      "llm-judge-input-tokens": 0,
      "llm-judge-output-tokens": 0,
      "llm-judge-total-tokens": 0,
      "llm-judge-latency-ms": 5000,
      "judged-dtm": "2024-01-15T10:05:28.000Z",
      "llm-judge": "anthropic.claude-3-sonnet-20240229-v1:0",
      "llm-judge-temp": 0.0,
      "llm-judge-params": {}
    }
  ]
}
```

## Key Workflow Sequences

### Scenario Generation Workflow

```mermaid
sequenceDiagram
    participant User as Browser SPA
    participant S3 as S3
    participant ECS as ECS Fargate
    participant Bedrock as Bedrock
    participant CW as CloudWatch

    User->>S3: Read project.json (get generation prompt + model config)
    User->>S3: List policies/ (verify policies exist)
    User->>ECS: RunTask(generate, project-slug, batch-config)

    activate ECS
    ECS->>S3: Read project.json
    ECS->>S3: Read all policies/*.md
    ECS->>CW: Log job start

    loop For each scenario in batch
        ECS->>Bedrock: Converse(generation prompt + policies)
        Bedrock-->>ECS: Generated scenario JSON
        ECS->>ECS: Validate against Scenario_Schema
        ECS->>CW: Log scenario generated
    end

    ECS->>S3: Write scenario-batches/<batch-id>.json
    ECS->>S3: Update project.json with batch config (batchConfigs[batch-id])
    ECS->>S3: Write jobs/<job-id>/status.json (completed)
    ECS->>CW: Log job complete
    deactivate ECS

    Note over User,S3: Meanwhile, browser polls
    loop Every 5 seconds
        User->>S3: GET jobs/<job-id>/status.json
        S3-->>User: Progress data
        User->>User: Update Progress Dashboard
    end
```

### Evaluation Execution Workflow

```mermaid
sequenceDiagram
    participant User as Browser SPA
    participant S3 as S3
    participant ECS as ECS Fargate
    participant Bedrock as Bedrock
    participant CW as CloudWatch

    User->>S3: Read project.json (get judgment prompt + model config)
    User->>ECS: RunTask(evaluate, project-slug, batch-id)

    activate ECS
    ECS->>S3: Read project.json
    ECS->>S3: Read scenario-batches/<batch-id>.json
    ECS->>ECS: Validate all scenarios against Scenario_Schema
    ECS->>CW: Log evaluation job start

    par For each Judgment LLM
        loop For each scenario (with concurrency limit)
            ECS->>Bedrock: Converse(judgment prompt + scenario)
            Bedrock-->>ECS: Judgment response
            ECS->>ECS: Parse response, record tokens + latency-ms
            ECS->>CW: Log invocation result
        end
        ECS->>S3: Write judged-scenarios/<batch-id>__<model-id>__<temp>__<params-hash>.json
    end

    ECS->>S3: Write jobs/<job-id>/status.json (completed)
    ECS->>CW: Log evaluation complete
    deactivate ECS

    Note over User,S3: Browser polls progress
    loop Every 5 seconds
        User->>S3: GET jobs/<job-id>/status.json
        S3-->>User: Progress with per-model breakdown
    end
```

### Project Creation Workflow

```mermaid
sequenceDiagram
    participant User as Browser SPA
    participant S3 as S3

    User->>User: Fill project name + description
    User->>S3: ListObjectsV2(prefix: projects/) — check slug uniqueness
    S3-->>User: Existing project slugs

    alt Slug is unique
        User->>S3: PutObject(projects/<slug>/project.json)
        User->>S3: PutObject(projects/<slug>/policies/.keep)
        User->>S3: PutObject(projects/<slug>/scenario-batches/.keep)
        User->>S3: PutObject(projects/<slug>/judged-scenarios/.keep)
        User->>User: Navigate to new project
    else Slug exists
        User->>User: Show error "Project name already exists"
    end
```

## Progress Tracking Mechanism

The Fargate task writes a `status.json` file to S3 every 5 seconds. The browser polls this file using TanStack Query with a 5-second refetch interval.

**Status file path:** `projects/<slug>/jobs/<job-id>/status.json`

**Example status.json (generation job):**
```json
{
  "jobId": "gen-2024-01-15-abc123",
  "jobType": "generate",
  "projectSlug": "nist-oscal-eval",
  "startedAt": "2024-01-15T10:00:00Z",
  "status": "running",
  "totalScenarios": 100,
  "completedScenarios": 47,
  "failedScenarios": 2,
  "elapsedSeconds": 312.5
}
```

**Example status.json (evaluation job):**
```json
{
  "jobId": "eval-2024-01-15-def456",
  "jobType": "evaluate",
  "projectSlug": "nist-oscal-eval",
  "startedAt": "2024-01-15T11:00:00Z",
  "status": "running",
  "totalScenarios": 100,
  "completedScenarios": 63,
  "failedScenarios": 1,
  "elapsedSeconds": 847.2,
  "models": [
    { "modelId": "anthropic.claude-3-sonnet-20240229-v1:0", "completed": 42, "failed": 0, "total": 100 },
    { "modelId": "amazon.nova-pro-v1:0", "completed": 21, "failed": 1, "total": 100 }
  ]
}
```

**Polling strategy:**
- TanStack Query `useQuery` with `refetchInterval: 5000` while `status !== "completed" && status !== "failed"`
- Automatically stops polling when job reaches terminal state
- Stale detection: if `elapsedSeconds` hasn't changed for 30+ seconds and status is "running", display warning that the task may have crashed

## Error Handling

### Bedrock API Errors

| Error Type | Strategy |
|-----------|----------|
| Throttling (429 / ThrottlingException) | Exponential backoff with jitter: 1s, 2s, 4s — max 3 retries |
| Service error (5xx) | Same retry strategy as throttling |
| Validation error (4xx, non-throttle) | Log error, set `judged-status: "failed"`, set `judged-compliant: null`, `judged-compliant-reason: null`, continue batch |
| Timeout | Treat as transient, retry up to 3 times |

### S3 Errors

| Error Type | Strategy |
|-----------|----------|
| Write failure (PutObject) | Retry with backoff (1s, 2s, 4s) — fail job if S3 unreachable after retries |
| Read failure (GetObject) | Retry once — fail job if object not found |
| Permission denied | Fail immediately with clear error message |

### Container Errors

| Error Type | Strategy |
|-----------|----------|
| Unhandled exception | Catch at top level, write `status: "failed"` to S3, log full traceback |
| OOM / crash | Fargate marks task STOPPED — browser detects via stale status.json |
| Invalid input data | Validate before processing — reject with descriptive error in status.json |

### Validation Errors

| Error Type | Strategy |
|-----------|----------|
| Scenario fails schema validation | Log with scenario details, skip entry, continue batch |
| Invalid Bedrock response (unparseable) | Log raw response, set `judged-status: "failed"` for that scenario, continue |
| project.json missing required fields | Fail job immediately with specific field error |

### Browser-Side Error Handling

- Network errors: TanStack Query retry (3 attempts with exponential backoff)
- S3 access denied: Refresh Cognito credentials, retry once
- Credential expiry: Auto-refresh via Cognito SDK credential provider
- Job trigger failure: Display error toast, allow retry

## Logging Strategy

### Fargate Container Logging

**Transport:** CloudWatch Logs via awslogs Docker log driver

**Format:** Structured JSON, one object per line

```json
{
  "timestamp": "2024-01-15T10:05:23.412Z",
  "level": "INFO",
  "jobId": "eval-2024-01-15-def456",
  "scenarioId": "scn-0042",
  "modelId": "anthropic.claude-3-sonnet-20240229-v1:0",
  "message": "Scenario invocation completed",
  "inputTokens": 1523,
  "outputTokens": 287,
  "latencyMs": 2341
}
```

**Events logged:**
- Job start (with full configuration)
- Job end (with summary statistics)
- Each scenario invocation start/end
- Each retry attempt (with attempt number and backoff duration)
- Each failure (with full error context and `judged-status: "failed"`)
- Each progress write to S3
- Schema validation failures

**Correlation:** All log entries include `jobId` as a correlation field. Evaluation logs also include `scenarioId` and `modelId`.

### Browser Logging

- Console logging for development
- Error boundary reporting for React component failures
- TanStack Query error callbacks for failed API calls

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Scenario_Batch serialization round-trip

*For any* valid list of Scenario objects (each with scenario-id, scenario-detail, is-compliant, non-compliant-reason), wrapping them in `{"scenarios": [...]}`, serializing to JSON, and deserializing back should produce an identical list of Scenario objects with exactly four fields per entry, and the result must be valid JSON.

**Validates: Requirements 2.7, 3.3, 5.1, 5.2, 5.4**

### Property 2: Ground truth label consistency

*For any* valid Scenario, if `is-compliant` is true then `non-compliant-reason` must be an empty string, and if `is-compliant` is false then `non-compliant-reason` must be a non-empty string.

**Validates: Requirements 4.1, 4.2, 4.3**

### Property 3: Unique scenario-id within a batch

*For any* Scenario_Batch containing N scenarios, all N `scenario-id` values must be distinct strings with no duplicates.

**Validates: Requirements 3.7, 5.3**

### Property 4: Policies_Referenced count correctness

*For any* generated scenario configured with policies-per-scenario = K, the Policies_Referenced annotation at the end of `scenario-detail` should contain exactly K policy identifiers, and each identifier must exist in the input policy set.

**Validates: Requirements 2.2, 3.5**

### Property 5: Batch size and compliant ratio within tolerance

*For any* Batch_Configuration specifying batch size N and compliant ratio R, the resulting Scenario_Batch should contain exactly N scenarios, and the fraction of scenarios where `is-compliant` is true should be within R ± 0.05.

**Validates: Requirements 2.5**

### Property 6: ProjectConfig serialization round-trip

*For any* valid ProjectConfig object (including per-model inference params with temperature, maxTokens, and topP for each Judgment LLM, plus model-specific params), serializing to JSON and deserializing back should produce an equivalent object with each model's individual parameters preserved independently.

**Validates: Requirements 6.5, 6.6, 10.2**

### Property 7: JudgedScenario serialization round-trip

*For any* valid JudgedScenarioFile wrapped as `{"scenarios": [...]}`, serializing to JSON and deserializing back should produce an identical structure. Additionally, for each JudgedScenario: `llm-judge-total-tokens` must equal `llm-judge-input-tokens` + `llm-judge-output-tokens`, `judged-dtm` must be a valid ISO 8601 timestamp, and `llm-judge-latency-ms` must be a non-negative integer.

**Validates: Requirements 13.1, 13.5, 13.8, 7.3, 7.4, 7.5**

### Property 8: Original scenario fields preserved in judged output

*For any* Scenario that is evaluated into a JudgedScenario, the four original fields (`scenario-id`, `scenario-detail`, `is-compliant`, `non-compliant-reason`) must be preserved unchanged in the judged output.

**Validates: Requirements 13.2**

### Property 9: Judged-status conditional nullability

*For any* JudgedScenario, if `judged-status` is "failed" then `judged-compliant` must be null and `judged-compliant-reason` must be null. If `judged-status` is "success" then `judged-compliant` must be a boolean (not null) and `judged-compliant-reason` must be a string (not null).

**Validates: Requirements 13.3, 13.4, 7.12**

### Property 10: Input count equals output count

*For any* input Scenario_Batch of N scenarios evaluated against a Judgment LLM, the resulting JudgedScenarioFile must contain exactly N JudgedScenario entries in its `scenarios` array.

**Validates: Requirements 13.9**

### Property 11: Deterministic output filename

*For any* combination of batch-id, model-id, temperature, and params-hash, the generated output filename should be deterministic — the same inputs must always produce the same filename, and different input combinations must produce different filenames.

**Validates: Requirements 7.7, 7.8**

### Property 12: Retry backoff timing and failure recording

*For any* sequence of consecutive invocation failures (up to max retries = 3), the delay between retries should follow exponential backoff (base × 2^attempt) with jitter. After 3 failed attempts, the scenario should be recorded with `judged-status: "failed"`, `judged-compliant: null`, `judged-compliant-reason: null`, and processing should continue with the next scenario.

**Validates: Requirements 7.11, 7.12**

### Property 13: Unique project slug enforcement

*For any* two projects with names that produce the same slug, the system should reject the creation of the second project. For any two projects with names that produce different slugs, both should be successfully created.

**Validates: Requirements 10.5**

### Property 14: S3 metadata extraction correctness

*For any* S3 ListObjectsV2 response containing objects with Key, LastModified, and Size fields, the metadata extraction function should correctly produce filename (last path segment of Key), lastModified (ISO string), and size (integer bytes) for each entry.

**Validates: Requirements 1.3**

### Property 15: Schema validation rejects invalid data

*For any* JSON object that does not conform to the Scenario_Schema (missing required fields, wrong types, extra fields), the validation function should reject it and provide a descriptive error. For any JSON object that does conform, validation should accept it.

**Validates: Requirements 5.5, 5.6, 13.10, 13.11**

## Testing Strategy

### Unit Tests (Frontend — Vitest + React Testing Library)

- Schema validation functions (Scenario, JudgedScenario, ProjectConfig)
- S3 path construction helpers
- Slug generation and uniqueness logic
- Progress dashboard state machine (polling, stale detection)
- Batch configuration form validation
- Model-specific parameter resolution
- Breadcrumb navigation logic
- S3 metadata extraction from ListObjectsV2 response
- Output filename generation logic
- ECS RunTask parameter construction

### Unit Tests (Backend — pytest)

- Scenario schema validation (pydantic models)
- JudgedScenario schema validation (including judged-status/null consistency)
- Batch configuration parsing
- Progress file generation
- Retry logic (mocked Bedrock client)
- Scenario output file naming
- Compliant ratio enforcement logic
- Policies_Referenced parsing and validation
- Complexity stratum classification logic
- Token sum invariant (total = input + output)

### Property-Based Tests (Backend — Hypothesis)

Each property test maps directly to a Correctness Property defined above.

| Property | Test Description | Min Iterations |
|----------|-----------------|----------------|
| Property 1 | Scenario_Batch serialization round-trip (generate arbitrary Scenario lists, wrap in `{"scenarios": [...]}`, serialize/deserialize) | 100 |
| Property 2 | Ground truth label consistency (generate scenarios with random is-compliant, verify reason field invariant) | 100 |
| Property 3 | Unique scenario-id (generate batches of arbitrary size, verify no duplicates) | 100 |
| Property 5 | Batch size/ratio (generate random batch configs, verify output size and ratio tolerance) | 100 |
| Property 6 | ProjectConfig round-trip (generate arbitrary ProjectConfig with N models each having different temperature/topP/maxTokens, serialize/deserialize) | 100 |
| Property 7 | JudgedScenario round-trip (generate arbitrary JudgedScenarioFile with `{"scenarios": [...]}` wrapper, verify token sum, ISO timestamps, latency-ms ≥ 0) | 100 |
| Property 8 | Original fields preserved (generate Scenario, extend to JudgedScenario, verify 4 fields unchanged) | 100 |
| Property 9 | Judged-status conditional nullability (generate JudgedScenarios with random status, verify null/non-null consistency) | 100 |
| Property 10 | N in = N out (generate random-length batches, mock evaluation, verify output count) | 100 |
| Property 11 | Deterministic filename (generate random batch-id, model-id, temp, params-hash; verify same inputs → same name, different → different) | 100 |
| Property 12 | Retry backoff (generate sequences of failures, verify backoff timing and failure recording with null fields) | 100 |
| Property 14 | S3 metadata extraction (generate random S3 ListObjectsV2 response objects, verify correct filename/lastModified/size extraction) | 100 |
| Property 15 | Schema validation (generate valid and invalid JSON objects, verify accept/reject behavior) | 100 |

### Property-Based Tests (Frontend — fast-check)

| Property | Test Description | Min Iterations |
|----------|-----------------|----------------|
| Property 1 | ScenarioBatchFile round-trip (generate arbitrary scenarios, wrap in `{"scenarios": [...]}`, serialize/parse) | 100 |
| Property 6 | ProjectConfig round-trip (generate arbitrary configs with per-model topP/temperature/maxTokens) | 100 |
| Property 7 | JudgedScenarioFile round-trip (generate valid judged scenarios, verify token sum invariant) | 100 |
| Property 9 | Judged-status nullability (generate random judged-status, verify conditional null fields) | 100 |
| Property 11 | Filename generation (generate random batch-id, model-id, temp, params-hash combinations) | 100 |
| Property 13 | Slug uniqueness (generate random project names, verify collision detection) | 100 |
| Property 14 | S3 metadata extraction (generate mock ListObjectsV2 response, verify mapping) | 100 |

### Integration Tests

- S3 read/write with LocalStack
- Bedrock Converse API call with mocked responses (moto or manual mocks)
- End-to-end generation flow (mocked Bedrock, real S3 via LocalStack)
- End-to-end evaluation flow (mocked Bedrock, real S3 via LocalStack)
- Progress file polling lifecycle (write → poll → terminal state)
- Cognito credential flow (mocked identity pool)
- ECS RunTask parameter validation (verify correct environment variables passed)

### Testing Configuration

- Property-based tests: minimum 100 iterations per property
- PBT library (Python): Hypothesis
- PBT library (TypeScript): fast-check
- Each property test tagged with comment: `Feature: truepositive-eval-platform, Property N: <property title>`
- Integration tests use LocalStack for S3 and moto for Bedrock
- CI runs all property tests on every PR

## QuickSight Analytics Dashboard

### Data Pipeline: S3 → Glue → Athena → QuickSight

```mermaid
graph LR
    S3[S3 judged-scenarios/] --> Glue[Glue Crawler]
    Glue --> Catalog[Glue Data Catalog]
    Catalog --> Athena[Athena]
    Athena --> QS[QuickSight Dashboard]
    Pricing[Pricing Reference Table] --> Athena
```

1. **AWS Glue Crawler** — scheduled to crawl `projects/*/judged-scenarios/` and infer the Judged_Scenario_Schema
2. **Glue Data Catalog** — maintains the table definition, partitioned by project slug
3. **Amazon Athena** — provides SQL query interface over the S3 data
4. **Amazon QuickSight** — connects to Athena dataset, renders interactive visualizations

### Dashboard Visualizations

| Visualization | Type | Description |
|---------------|------|-------------|
| Confusion Matrix | Pivot/Heat map | Per-model TP/TN/FP/FN counts |
| Cost vs. Accuracy | Scatter plot | One point per model+params combo; X=cost, Y=accuracy |
| Accuracy by Complexity | Grouped bar chart | Accuracy per model broken down by Complexity_Stratum |
| FP/FN Rate Breakdown | Stacked bar chart | False positive and false negative rates per model |
| Model Ranking Table | Table | Sortable by accuracy, F1, cost, latency; conditional formatting |
| Cost-to-Achieve Threshold | Line chart | For each model, the estimated cost to reach 90%, 95%, 99% accuracy |
| Latency Distribution | Box plot | Mean, median, p95, p99 per model from `llm-judge-latency-ms` |

### Project Selector

- QuickSight Parameter bound to a dropdown Control
- Populated from distinct project slugs in the Athena table
- All visuals filter on selected project — dashboard refreshes on selection change

### Pricing Reference

Bedrock per-token pricing stored as a reference dataset (CSV in S3 or small Athena table):
- Joined with judged scenario data to compute per-invocation and aggregate costs
- Updated when Bedrock pricing changes

### Computed Metrics (Athena SQL / QuickSight Calculated Fields)

Correctness is computed directly by QuickSight from the Judged_Scenario_Files — there is no Scorer subsystem in the application code.

```sql
-- Binary correctness (only for scenarios where judged-status = 'success')
CASE
  WHEN "judged-status" = 'success' AND "judged-compliant" = "is-compliant" THEN 1
  WHEN "judged-status" = 'success' THEN 0
  ELSE NULL  -- exclude failed invocations from accuracy calculations
END AS correct

-- Confusion matrix cells (only for judged-status = 'success')
CASE WHEN "judged-status" = 'success' AND NOT "is-compliant" AND NOT "judged-compliant" THEN 1 ELSE 0 END AS true_positive
CASE WHEN "judged-status" = 'success' AND "is-compliant" AND "judged-compliant" THEN 1 ELSE 0 END AS true_negative
CASE WHEN "judged-status" = 'success' AND "is-compliant" AND NOT "judged-compliant" THEN 1 ELSE 0 END AS false_positive
CASE WHEN "judged-status" = 'success' AND NOT "is-compliant" AND "judged-compliant" THEN 1 ELSE 0 END AS false_negative

-- Cost per invocation
("llm-judge-input-tokens" * input_price_per_1k / 1000.0)
  + ("llm-judge-output-tokens" * output_price_per_1k / 1000.0) AS cost_usd

-- Latency metrics computed from llm-judge-latency-ms
-- Mean, median, p95, p99 per model via Athena aggregate functions
```

## Infrastructure Requirements

### AWS Resources

| Resource | Configuration |
|----------|--------------|
| S3 Bucket | Versioning enabled, CORS configured for browser access, lifecycle rule for job status cleanup |
| Cognito Identity Pool | Authenticated role with scoped IAM policy (no User Pool — single-user limitation) |
| ECS Cluster | Fargate launch type, no EC2 instances |
| ECR Repository | Store Python container image |
| IAM Role (Cognito Auth) | s3:GetObject, s3:PutObject, s3:ListBucket, s3:DeleteObject on eval bucket; ecs:RunTask on cluster; bedrock:ListFoundationModels |
| IAM Role (ECS Task) | s3:GetObject, s3:PutObject on eval bucket; bedrock:InvokeModel; logs:CreateLogStream, logs:PutLogEvents |
| IAM Role (ECS Execution) | ecr:GetAuthorizationToken, ecr:BatchGetImage, logs:CreateLogGroup |
| CloudWatch Log Group | `/ecs/truepositive-eval` with 30-day retention |
| Glue Crawler | Scheduled crawl of `projects/*/judged-scenarios/`, infers Judged_Scenario_Schema |
| Glue Data Catalog | Table definition for judged scenarios, partitioned by project slug |
| Athena Workgroup | Query engine over Glue catalog, S3 results bucket |
| QuickSight Dataset | Connects to Athena, includes pricing reference join |
| QuickSight Dashboard | Interactive analytics with project selector parameter |

### S3 CORS Configuration

```json
[
  {
    "AllowedHeaders": ["*"],
    "AllowedMethods": ["GET", "PUT", "POST", "DELETE", "HEAD"],
    "AllowedOrigins": ["http://localhost:5173", "https://<production-domain>"],
    "ExposeHeaders": ["ETag", "x-amz-meta-*"],
    "MaxAgeSeconds": 3600
  }
]
```

### ECS Task Definition (Key Parameters)

| Parameter | Value |
|-----------|-------|
| Launch type | FARGATE |
| CPU | 1024 (1 vCPU) |
| Memory | 4096 (4 GB) |
| Platform version | LATEST |
| Log driver | awslogs |
| Network mode | awsvpc |
| Environment variables | `PROJECT_SLUG`, `JOB_TYPE`, `JOB_ID`, `BATCH_ID`, `S3_BUCKET` |

### Frontend Build-Time Configuration

The SPA receives infrastructure details at build time via Vite environment variables:

| Variable | Example Value |
|----------|---------------|
| `VITE_S3_BUCKET` | `truepositive-eval-data` |
| `VITE_ECS_CLUSTER` | `arn:aws:ecs:us-east-1:123456789012:cluster/tp-eval` |
| `VITE_TASK_DEFINITION` | `arn:aws:ecs:us-east-1:123456789012:task-definition/tp-evaluator:1` |
| `VITE_SUBNETS` | `subnet-abc123,subnet-def456` |
| `VITE_SECURITY_GROUPS` | `sg-abc123` |
| `VITE_COGNITO_IDENTITY_POOL_ID` | `us-east-1:xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx` |
| `VITE_AWS_REGION` | `us-east-1` |

