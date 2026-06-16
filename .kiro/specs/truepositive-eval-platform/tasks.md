# Implementation Plan: TruePositive Eval Platform

## Overview

This implementation plan delivers the TruePositive LLM evaluation platform in four incremental MVP phases. Each phase builds on the prior phase and produces a usable increment. The frontend is TypeScript/React/Vite and the backend is Python 3.12 on ECS Fargate. Infrastructure is defined in AWS CDK (TypeScript).

## Tasks

- [x] 1. MVP 1 — Infrastructure + S3 File Browser
  - [x] 1.1 Create CDK infrastructure stack
    - Create `infra/` directory with CDK TypeScript project (`cdk init app --language typescript`)
    - Define S3 bucket with versioning enabled and CORS configuration for browser access
    - Define Cognito Identity Pool with authenticated IAM role (s3, ecs:RunTask, bedrock:ListFoundationModels permissions)
    - Define ECS Cluster (Fargate launch type), ECR repository, ECS Task Definition (1 vCPU, 4GB memory, awslogs driver)
    - Define IAM roles: Cognito authenticated role, ECS task role (s3, bedrock:InvokeModel, logs), ECS execution role (ecr, logs)
    - Define CloudWatch Log Group `/ecs/truepositive-eval` with 30-day retention
    - Output all resource ARNs/IDs needed by the frontend as CDK outputs
    - _Requirements: 9.3, 10.1_
    - _Files: `infra/lib/truepositive-stack.ts`, `infra/bin/truepositive.ts`, `infra/package.json`, `infra/tsconfig.json`, `infra/cdk.json`_

  - [x] 1.2 Scaffold React SPA with Cognito authentication
    - Initialize Vite + React + TypeScript project in `frontend/`
    - Install dependencies: `@aws-sdk/client-s3`, `@aws-sdk/client-ecs`, `@aws-sdk/client-bedrock`, `@aws-sdk/client-cognito-identity`, `@aws-sdk/credential-providers`, `@tanstack/react-query`, `tailwindcss`
    - Create `.env.example` with all `VITE_*` environment variables
    - Implement Cognito credential provider that fetches temporary AWS credentials from the Identity Pool
    - Create authenticated AWS SDK client factory (S3Client, ECSClient, BedrockClient)
    - Create `App.tsx` with TanStack QueryClientProvider and basic routing shell
    - _Requirements: 11.1_
    - _Files: `frontend/package.json`, `frontend/vite.config.ts`, `frontend/tsconfig.json`, `frontend/tailwind.config.js`, `frontend/src/main.tsx`, `frontend/src/App.tsx`, `frontend/src/lib/aws-clients.ts`, `frontend/src/lib/auth.ts`, `frontend/.env.example`_

  - [x] 1.3 Implement S3 folder tree browser component
    - Create `useS3Tree` hook using TanStack Query + S3 ListObjectsV2 with delimiter-based folder navigation
    - Create `FolderTree` component that renders expandable/collapsible tree nodes for projects and subfolders
    - Create `Breadcrumb` component showing current location within the S3 tree
    - Implement lazy loading of subfolder contents on expand
    - Display file metadata: filename (last path segment), lastModified, size from ListObjectsV2 response
    - _Requirements: 1.3, 11.1, 11.6_
    - _Files: `frontend/src/hooks/useS3Tree.ts`, `frontend/src/components/FolderTree.tsx`, `frontend/src/components/Breadcrumb.tsx`, `frontend/src/lib/s3-helpers.ts`_

  - [x]* 1.4 Write property test for S3 metadata extraction (fast-check)
    - **Property 14: S3 metadata extraction correctness**
    - Generate arbitrary S3 ListObjectsV2 response objects with Key, LastModified, Size fields
    - Verify correct extraction of filename (last path segment), lastModified (ISO string), and size (integer bytes)
    - **Validates: Requirements 1.3**
    - _Files: `frontend/src/lib/__tests__/s3-helpers.property.test.ts`_

  - [x] 1.5 Implement read/write pane for file contents
    - Create `FileViewer` component that fetches file content via S3 GetObject when a file is selected
    - Implement edit mode with save button that writes back via S3 PutObject
    - Support file upload (drag-and-drop or file picker) into any folder via S3 PutObject
    - Support file deletion with confirmation prompt via S3 DeleteObject
    - _Requirements: 11.2, 11.3, 11.4, 11.5_
    - _Files: `frontend/src/components/FileViewer.tsx`, `frontend/src/components/FileUpload.tsx`, `frontend/src/hooks/useS3File.ts`_

  - [x] 1.6 Implement Project CRUD and project.json management
    - Define TypeScript interfaces for `ProjectConfig`, `ModelConfig`, `BatchConfiguration` matching the design schema
    - Implement `createProject`: generate slug from name, check uniqueness via ListObjectsV2, create project.json + `.keep` files for subfolders (policies/, scenario-batches/, judged-scenarios/)
    - Implement `deleteProject`: confirmation prompt, then recursive DeleteObjects on project prefix
    - Implement `listProjects`: ListObjectsV2 with prefix `projects/` and delimiter, read each project.json for display metadata
    - Create `ProjectList` page showing all projects with name, description, creation date
    - Create `CreateProjectDialog` with name, description fields and slug preview
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5_
    - _Files: `frontend/src/types/project.ts`, `frontend/src/hooks/useProjects.ts`, `frontend/src/components/ProjectList.tsx`, `frontend/src/components/CreateProjectDialog.tsx`, `frontend/src/lib/project-service.ts`_

  - [x]* 1.7 Write property test for slug uniqueness enforcement (fast-check)
    - **Property 13: Unique project slug enforcement**
    - Generate random project names, verify slug collision detection logic
    - Verify that identical slugs are rejected and different slugs are accepted
    - **Validates: Requirements 10.5**
    - _Files: `frontend/src/lib/__tests__/project-service.property.test.ts`_

  - [x] 1.8 Implement policy upload and file listing
    - Create `PoliciesView` component that lists files in a project's `policies/` subfolder
    - Display filename, last modified timestamp, and file size from S3 metadata
    - Support uploading `.md` files to the policies folder
    - _Requirements: 1.1, 1.2, 1.3_
    - _Files: `frontend/src/components/PoliciesView.tsx`_

- [x] 2. Checkpoint — MVP 1 complete
  - Ensure all tests pass, ask the user if questions arise.

- [x] 3. MVP 2 — Scenario Generation Pipeline
  - [x] 3.1 Create Python Fargate container scaffold
    - Create `backend/` directory with Python project structure
    - Create `Dockerfile` (Python 3.12 slim, install dependencies, set entrypoint)
    - Create `requirements.txt` with boto3, aioboto3, pydantic, structlog
    - Create `entrypoint.py` that reads environment variables (JOB_TYPE, PROJECT_SLUG, JOB_ID, BATCH_ID, S3_BUCKET) and dispatches to generate or evaluate handler
    - Configure structured JSON logging via structlog with jobId correlation field
    - _Requirements: 7.6, 9.1_
    - _Files: `backend/Dockerfile`, `backend/requirements.txt`, `backend/src/entrypoint.py`, `backend/src/logging_config.py`_

  - [x] 3.2 Implement pydantic schemas for Scenario and ScenarioBatchFile
    - Create `Scenario` model with scenario-id, scenario-detail, is-compliant, non-compliant-reason fields
    - Add `model_validator` for ground truth label consistency (compliant → empty reason, non-compliant → non-empty reason)
    - Create `ScenarioBatchFile` model with `scenarios: list[Scenario]` wrapper
    - Create `BatchConfiguration` model with policiesPerScenario, scenarioLength, batchSize, compliantRatio, generationLlm, generationPrompt
    - Create `ProjectConfig` model with all fields including modelConfig and batchConfigs
    - _Requirements: 5.1, 5.2, 4.1, 4.2, 4.3_
    - _Files: `backend/src/schemas.py`_

  - [x]* 3.3 Write property tests for Scenario schemas (Hypothesis)
    - **Property 1: Scenario_Batch serialization round-trip**
    - Generate arbitrary valid Scenario lists, wrap in `{"scenarios": [...]}`, serialize to JSON and deserialize, verify identical output
    - **Validates: Requirements 2.7, 3.3, 5.1, 5.2, 5.4**
    - _Files: `backend/tests/test_scenario_properties.py`_

  - [x]* 3.4 Write property test for ground truth label consistency (Hypothesis)
    - **Property 2: Ground truth label consistency**
    - Generate scenarios with random is-compliant values, verify that compliant → empty reason and non-compliant → non-empty reason
    - **Validates: Requirements 4.1, 4.2, 4.3**
    - _Files: `backend/tests/test_scenario_properties.py`_

  - [x]* 3.5 Write property test for unique scenario-id (Hypothesis)
    - **Property 3: Unique scenario-id within a batch**
    - Generate batches of arbitrary size, verify all scenario-id values are distinct
    - **Validates: Requirements 3.7, 5.3**
    - _Files: `backend/tests/test_scenario_properties.py`_

  - [x] 3.6 Implement scenario generation logic
    - Create `generator.py` with main generation handler
    - Read project.json from S3 to get generation prompt and model config
    - Read all policy files from `policies/` subfolder in S3
    - For each scenario in batch: call Bedrock Converse API with generation prompt + selected policies
    - Parse Bedrock response into Scenario objects, validate against schema
    - Assign unique scenario-id to each generated scenario
    - Append Policies_Referenced annotation at end of scenario-detail
    - Handle configurable compliant-to-non-compliant ratio distribution
    - On validation failure: log with rule identifiers and reason, skip entry, continue
    - Write completed ScenarioBatchFile to `scenario-batches/<batch-id>.json`
    - Update project.json batchConfigs with the batch configuration used
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 4.1, 4.2, 4.3, 5.1, 5.2, 5.3, 5.4_
    - _Files: `backend/src/generator.py`, `backend/src/bedrock_client.py`, `backend/src/s3_client.py`_

  - [x] 3.7 Implement progress tracking (status.json writes every 5s)
    - Create `progress.py` with async progress writer that writes `status.json` to `projects/<slug>/jobs/<job-id>/status.json` every 5 seconds
    - Include fields: jobId, jobType, projectSlug, startedAt, status, totalScenarios, completedScenarios, failedScenarios, elapsedSeconds
    - Write final status (completed/failed) on job termination
    - Implement top-level exception handler that writes `status: "failed"` with error message
    - _Requirements: 7.9, 7.10_
    - _Files: `backend/src/progress.py`_

  - [x]* 3.8 Write property test for ProjectConfig round-trip (Hypothesis)
    - **Property 6: ProjectConfig serialization round-trip**
    - Generate arbitrary ProjectConfig objects with N models each having different temperature/topP/maxTokens and model-specific params
    - Serialize to JSON and deserialize back, verify per-model parameters preserved independently
    - **Validates: Requirements 6.5, 6.6, 10.2**
    - _Files: `backend/tests/test_config_properties.py`_

  - [x] 3.9 Implement browser UI for triggering generation and polling progress
    - Create `GenerationConfigForm` component for Batch_Configuration (policies per scenario, scenario length, batch size, compliant ratio)
    - Create `GenerationLlmSelector` component using Bedrock ListFoundationModels
    - Implement ECS RunTask trigger with JOB_TYPE=generate and batch config passed as environment variables
    - Create `ProgressDashboard` component that polls `status.json` via TanStack Query with 5s refetchInterval
    - Display progress: total scenarios, completed, failed, elapsed time
    - Stop polling when status reaches "completed" or "failed"
    - Implement stale detection: warn if elapsedSeconds hasn't changed for 30+ seconds
    - _Requirements: 2.1, 6.1, 6.2, 7.9, 7.10_
    - _Files: `frontend/src/components/GenerationConfigForm.tsx`, `frontend/src/components/GenerationLlmSelector.tsx`, `frontend/src/components/ProgressDashboard.tsx`, `frontend/src/hooks/useJobProgress.ts`, `frontend/src/lib/ecs-service.ts`_

  - [x] 3.10 Implement prompt management UI
    - Create `PromptEditor` component for authoring generation prompt and judgment prompt
    - Read/write prompts as fields in project.json via S3
    - Validate that generation prompt exists before allowing generation trigger (show message if missing)
    - Validate that judgment prompt exists before allowing evaluation trigger (show message if missing)
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5_
    - _Files: `frontend/src/components/PromptEditor.tsx`_

- [x] 4. Checkpoint — MVP 2 complete
  - Ensure all tests pass, ask the user if questions arise.

- [x] 5. MVP 3 — Evaluation Execution Pipeline
  - [x] 5.1 Implement pydantic schemas for JudgedScenario and JudgedScenarioFile
    - Create `JudgedScenario` model extending Scenario with all judgment fields (judged-status, judged-compliant, judged-compliant-reason, token counts, latency-ms, judged-dtm, llm-judge, llm-judge-temp, llm-judge-params)
    - Add `model_validator` for judged-status conditional nullability (failed → null fields, success → non-null fields)
    - Add `model_validator` for token sum invariant (total = input + output)
    - Create `JudgedScenarioFile` model with `scenarios: list[JudgedScenario]` wrapper
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8_
    - _Files: `backend/src/schemas.py`_

  - [x]* 5.2 Write property tests for JudgedScenario schemas (Hypothesis)
    - **Property 7: JudgedScenario serialization round-trip**
    - Generate arbitrary valid JudgedScenarioFile objects, serialize/deserialize, verify token sum, ISO timestamps, latency ≥ 0
    - **Validates: Requirements 13.1, 13.5, 13.8, 7.3, 7.4, 7.5**
    - _Files: `backend/tests/test_judged_scenario_properties.py`_

  - [x]* 5.3 Write property test for original fields preserved (Hypothesis)
    - **Property 8: Original scenario fields preserved in judged output**
    - Generate Scenario, extend to JudgedScenario, verify 4 original fields unchanged
    - **Validates: Requirements 13.2**
    - _Files: `backend/tests/test_judged_scenario_properties.py`_

  - [x]* 5.4 Write property test for judged-status conditional nullability (Hypothesis)
    - **Property 9: Judged-status conditional nullability**
    - Generate JudgedScenarios with random judged-status, verify null/non-null field consistency
    - **Validates: Requirements 13.3, 13.4, 7.12**
    - _Files: `backend/tests/test_judged_scenario_properties.py`_

  - [x]* 5.5 Write property test for input count equals output count (Hypothesis)
    - **Property 10: Input count equals output count**
    - Generate random-length scenario batches, mock evaluation, verify output array length matches input
    - **Validates: Requirements 13.9**
    - _Files: `backend/tests/test_judged_scenario_properties.py`_

  - [x] 5.6 Implement evaluation execution logic with parallel per-model execution
    - Create `evaluator.py` with main evaluation handler
    - Read project.json from S3 to get judgment prompt, model config (Judgment LLMs with per-model inference params and model-specific params)
    - Read and validate scenario batch from S3 against Scenario_Schema (reject non-conforming with descriptive error)
    - For each Judgment LLM: execute scenarios concurrently using `asyncio.Semaphore` for per-model concurrency limit
    - For each scenario-model invocation: call Bedrock Converse API with judgment prompt + scenario, record response, tokens, latency-ms, timestamp
    - Parse model response to extract judged-compliant boolean and judged-compliant-reason string
    - Record llm-judge, llm-judge-temp, llm-judge-params per invocation
    - Run Evaluation_Jobs in parallel across models (each model's batch is an independent job)
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.13, 5.5, 5.6, 6.5, 6.6, 6.9, 6.10, 6.11, 6.12_
    - _Files: `backend/src/evaluator.py`_

  - [x] 5.7 Implement exponential backoff retry logic
    - Create retry decorator/function with exponential backoff: 1s, 2s, 4s delays with jitter
    - Maximum 3 retry attempts for throttling (429), service errors (5xx), and timeouts
    - After all retries exhausted: record scenario with `judged-status: "failed"`, `judged-compliant: null`, `judged-compliant-reason: null`
    - Validation errors (4xx non-throttle): fail immediately without retry, record as failed
    - Log each retry attempt with attempt number and backoff duration
    - Continue processing remaining scenarios after any failure
    - _Requirements: 7.11, 7.12_
    - _Files: `backend/src/retry.py`_

  - [x]* 5.8 Write property test for retry backoff and failure recording (Hypothesis)
    - **Property 12: Retry backoff timing and failure recording**
    - Generate sequences of consecutive failures, verify backoff follows exponential pattern (base × 2^attempt)
    - Verify after 3 failures: judged-status="failed", judged-compliant=null, judged-compliant-reason=null
    - Verify processing continues with next scenario
    - **Validates: Requirements 7.11, 7.12**
    - _Files: `backend/tests/test_retry_properties.py`_

  - [x] 5.9 Implement deterministic output filename generation
    - Create filename generator: `<batch-id>__<model-id>__<temp>__<params-hash>.json`
    - params-hash: stable hash of sorted model-specific params (empty object → consistent hash)
    - Write one Judged_Scenario_File per unique combination of model + inference params + batch
    - _Requirements: 7.7, 7.8_
    - _Files: `backend/src/filename.py`_

  - [x]* 5.10 Write property test for deterministic output filename (Hypothesis)
    - **Property 11: Deterministic output filename**
    - Generate random batch-id, model-id, temperature, params-hash combinations
    - Verify same inputs → same filename, different inputs → different filename
    - **Validates: Requirements 7.7, 7.8**
    - _Files: `backend/tests/test_filename_properties.py`_

  - [x] 5.11 Integrate progress tracking for evaluation jobs (per-model breakdown)
    - Extend progress writer to include `models` array in status.json with per-model progress: modelId, completed, failed, total
    - Update status.json every 5 seconds during evaluation
    - _Requirements: 7.9, 7.10_
    - _Files: `backend/src/progress.py`, `backend/src/evaluator.py`_

  - [x] 5.12 Implement browser UI for evaluation triggering and model configuration
    - Create `JudgmentLlmSelector` component for selecting multiple Judgment LLMs with per-model inference params (temperature, max tokens, top-p)
    - Implement model-specific parameter UI: query Model_Capabilities per selected model, conditionally show applicable options (e.g., deep reasoning for Nova)
    - Create `EvaluationTriggerPanel` that validates judgment prompt exists, then triggers ECS RunTask with JOB_TYPE=evaluate
    - Extend `ProgressDashboard` to show per-model progress breakdown (model name, completed, remaining, failures, elapsed)
    - _Requirements: 6.1, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 6.11, 6.12, 7.9, 7.10_
    - _Files: `frontend/src/components/JudgmentLlmSelector.tsx`, `frontend/src/components/ModelSpecificParams.tsx`, `frontend/src/components/EvaluationTriggerPanel.tsx`_

  - [x]* 5.13 Write property tests for schema validation rejects invalid data (Hypothesis)
    - **Property 15: Schema validation rejects invalid data**
    - Generate JSON objects that do not conform to Scenario_Schema (missing fields, wrong types), verify rejection with descriptive error
    - Generate valid JSON objects, verify acceptance
    - **Validates: Requirements 5.5, 5.6, 13.10, 13.11**
    - _Files: `backend/tests/test_validation_properties.py`_

  - [x]* 5.14 Write frontend property tests for judged scenario schemas (fast-check)
    - **Property 7: JudgedScenarioFile round-trip (frontend)**
    - Generate valid judged scenarios in TypeScript, verify token sum invariant
    - **Property 9: Judged-status nullability (frontend)**
    - Generate random judged-status, verify conditional null fields
    - **Property 11: Filename generation (frontend)**
    - Generate random batch-id, model-id, temp, params-hash combinations, verify deterministic filename
    - **Validates: Requirements 13.1, 13.3, 13.4, 7.7, 7.8**
    - _Files: `frontend/src/lib/__tests__/judged-scenario.property.test.ts`, `frontend/src/lib/__tests__/filename.property.test.ts`_

- [x] 6. Checkpoint — MVP 3 complete
  - Ensure all tests pass, ask the user if questions arise.

- [x] 7. MVP 4 — QuickSight Analytics Dashboard
  - [x] 7.1 Add Glue Crawler and Athena resources to CDK stack
    - Define Glue Crawler that crawls `projects/*/judged-scenarios/` path in S3
    - Define Glue Database and Table in Data Catalog, partitioned by project slug
    - Define Athena Workgroup with S3 results bucket location
    - Define IAM roles for Glue Crawler (s3:GetObject, s3:ListBucket on judged-scenarios paths)
    - _Requirements: 8.1, 8.11_
    - _Files: `infra/lib/analytics-stack.ts`_

  - [x] 7.2 Create Athena table definition and computed metrics
    - Define Athena table DDL matching JudgedScenarioSchema fields with appropriate column types
    - Create SQL views/named queries for computed metrics: binary correctness, confusion matrix cells (TP/TN/FP/FN), cost per invocation, latency aggregates (mean, median, p95, p99)
    - Create pricing reference table (CSV in S3 or Athena table) with Bedrock per-token input/output pricing per model
    - _Requirements: 8.3, 8.4, 8.5, 8.6, 8.7, 8.9, 8.10_
    - _Files: `infra/lib/analytics-stack.ts`, `infra/athena-queries/`, `infra/data/bedrock-pricing.csv`_

  - [x] 7.3 Define QuickSight dataset and dashboard resources
    - Define QuickSight DataSource connecting to Athena workgroup
    - Define QuickSight Dataset with pricing reference join
    - Define QuickSight Dashboard with project selector parameter (dropdown bound to distinct project slugs)
    - Define calculated fields for accuracy, F1 score, cost-to-achieve threshold analysis
    - _Requirements: 8.1, 8.2, 8.9_
    - _Files: `infra/lib/quicksight-stack.ts`_

  - [x] 7.4 Configure QuickSight dashboard visualizations
    - Confusion Matrix: pivot/heat map per Judgment LLM showing TP/TN/FP/FN counts
    - Cost vs. Accuracy: scatter plot with one point per model+params combo (X=estimated cost, Y=accuracy %)
    - Accuracy by Complexity: grouped bar chart per model broken down by Complexity_Stratum
    - FP/FN Rate Breakdown: stacked bar chart showing false positive and false negative rates per model
    - Model Ranking Table: sortable by accuracy, F1, cost, latency with conditional formatting
    - Cost-to-Achieve Threshold: line chart for each model showing estimated cost to reach 90%, 95%, 99% accuracy
    - Latency Distribution: box plot with mean, median, p95, p99 per model
    - _Requirements: 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.10_
    - _Files: `infra/lib/quicksight-stack.ts`_

  - [x] 7.5 Add pricing reference table for cost computation
    - Create CSV file with Bedrock model pricing (model ID, input price per 1K tokens, output price per 1K tokens)
    - Upload to S3 and reference in Athena/QuickSight dataset join
    - Document update process when Bedrock pricing changes
    - _Requirements: 8.9_
    - _Files: `infra/data/bedrock-pricing.csv`, `infra/lib/analytics-stack.ts`_

- [x] 8. Final Checkpoint — All MVPs complete
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP delivery
- Each task references specific requirements for traceability
- Checkpoints ensure incremental validation between MVP phases
- Property tests validate universal correctness properties from the design document
- Unit tests validate specific examples and edge cases
- Frontend uses TypeScript + React + Vite + TanStack Query + Tailwind CSS + AWS SDK v3
- Backend uses Python 3.12 + boto3 + aioboto3 + pydantic + structlog
- Infrastructure uses AWS CDK (TypeScript)
- Property-based testing libraries: Hypothesis (Python), fast-check (TypeScript)
- S3 is the sole data store — no database required
- All progress tracking uses S3 status.json polling pattern

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "3.1"] },
    { "id": 2, "tasks": ["1.3", "1.6", "3.2"] },
    { "id": 3, "tasks": ["1.4", "1.5", "1.7", "1.8", "3.3", "3.4", "3.5", "3.8"] },
    { "id": 4, "tasks": ["3.6", "3.7", "3.10"] },
    { "id": 5, "tasks": ["3.9"] },
    { "id": 6, "tasks": ["5.1", "5.7", "5.9"] },
    { "id": 7, "tasks": ["5.2", "5.3", "5.4", "5.5", "5.8", "5.10", "5.13"] },
    { "id": 8, "tasks": ["5.6", "5.11"] },
    { "id": 9, "tasks": ["5.12", "5.14"] },
    { "id": 10, "tasks": ["7.1", "7.5"] },
    { "id": 11, "tasks": ["7.2"] },
    { "id": 12, "tasks": ["7.3"] },
    { "id": 13, "tasks": ["7.4"] }
  ]
}
```
