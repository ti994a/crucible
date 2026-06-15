# TruePositive

**Domain-specific LLM evaluation platform built on Amazon Bedrock.**

Every organization deploying LLMs for structured judgment tasks faces the same unsolved problem: *which model should I use for my specific workload?* Generic benchmarks measure general reasoning — they do not predict how a model performs when judging whether a clinical note is correctly coded, whether a federal contract clause satisfies FAR requirements, or whether a corporate sustainability report meets GRI disclosure standards.

TruePositive takes any structured policy/requirements catalog as input, generates complexity-stratified evaluation scenarios with embedded ground truth labels using the LLM-as-a-Judge methodology, runs them against any combination of Bedrock models, and produces data-driven cost/accuracy/latency analytics — enabling teams to make empirically grounded model selection decisions.

---

## Architecture

```mermaid
graph TB
    subgraph Browser["Browser (React SPA)"]
        UI[React + TypeScript + Vite]
        SDK[AWS SDK v3]
    end

    subgraph AWS["AWS Cloud"]
        Cognito[Cognito Identity Pool]
        S3[(S3 Bucket — versioning enabled)]
        ECS[ECS Fargate Tasks]
        Bedrock[Amazon Bedrock]
        Glue[Glue Crawler]
        Athena[Athena]
        QS[QuickSight Dashboard]
        CW[CloudWatch Logs]
    end

    UI --> SDK
    SDK --> Cognito
    SDK --> S3
    SDK --> ECS

    ECS --> S3
    ECS --> Bedrock
    ECS --> CW

    S3 --> Glue
    Glue --> Athena
    Athena --> QS
```

| Layer | Technology | Purpose |
|-------|-----------|---------|
| Frontend | React + TypeScript + Vite + Tailwind | S3 file browser, config editor, job launcher, progress dashboard |
| Auth | Amazon Cognito Identity Pool | Temporary AWS credentials for browser |
| Storage | Amazon S3 (versioning enabled) | Single source of truth for all data |
| Compute | ECS Fargate (Python 3.12) | Long-running generation and evaluation jobs |
| AI | Amazon Bedrock (Converse API) | Scenario generation + model judgment |
| Analytics | Glue → Athena → QuickSight | Interactive visual analytics dashboard |
| Logging | CloudWatch Logs | Structured JSON logging from Fargate tasks |

**Key design decisions:**
- No backend API server — the browser calls AWS directly
- S3 is the sole data store — no database
- Fargate for long-running jobs (hours) — survives browser close
- Structured JSON everywhere — portable, inspectable, no proprietary formats

---

## How It Works

```mermaid
sequenceDiagram
    participant User as Browser
    participant S3 as S3
    participant Fargate as ECS Fargate
    participant Bedrock as Bedrock

    Note over User,S3: 1. Setup
    User->>S3: Upload policy Markdown files
    User->>S3: Edit project.json (prompts + model config)

    Note over User,Fargate: 2. Generate Scenarios
    User->>Fargate: Trigger generation task
    Fargate->>S3: Read policies + generation prompt
    Fargate->>Bedrock: Generate scenarios (Converse API)
    Fargate->>S3: Write Scenario_Batch JSON

    Note over User,Fargate: 3. Evaluate
    User->>Fargate: Trigger evaluation task
    Fargate->>S3: Read scenario batch + judgment prompt
    Fargate->>Bedrock: Judge each scenario (parallel per model)
    Fargate->>S3: Write Judged_Scenario_File JSON

    Note over User,S3: 4. Analyze
    User->>S3: QuickSight reads judged scenarios
    S3-->>User: Dashboard: confusion matrices, cost/accuracy plots
```

---

## Project Structure (S3)

Each project is a self-contained S3 folder:

```
s3://<bucket>/projects/<project-slug>/
├── project.json                    # Metadata + model config + prompts (all-in-one)
├── policies/                       # Uploaded Markdown policy files
│   ├── ac-17.md
│   ├── pe-11.md
│   └── ...
├── scenario-batches/               # Generated scenarios
│   ├── <batch-id>.json             # Array of scenarios
│   └── <batch-id>.meta.json        # Generation config snapshot
├── judged-scenarios/               # Evaluation results
│   └── <batch-id>__<model>__<temp>__<hash>.json
└── jobs/                           # Active job progress
    └── <job-id>/status.json
```

---

## Data Schemas

### Scenario

```json
{
  "scenario-id": "scenario-id-1",
  "scenario-detail": "Acme Corp implemented... Policies referenced: policy_AC-17, policy_PE-11",
  "is-compliant": false,
  "non-compliant-reason": "Violates AC-17: remote access not restricted to authorized personnel..."
}
```

### Judged Scenario

```json
{
  "scenarios": [
    {
      "scenario-id": "scenario-id-1",
      "scenario-detail": "...",
      "is-compliant": false,
      "non-compliant-reason": "...",
      "judged-compliant": false,
      "judged-compliant-reason": "The scenario violates AC-17 because...",
      "llm-judge-input-tokens": 2847,
      "llm-judge-output-tokens": 312,
      "llm-judge-total-tokens": 3159,
      "judged-dtm": "2026-01-15T12:05:33Z",
      "llm-judge": "us.anthropic.claude-sonnet-4-20250514-v1:0",
      "llm-judge-temp": 0.0,
      "llm-judge-params": {}
    }
  ]
}
```

---

## QuickSight Dashboard

The analytics dashboard provides:

| Visualization | What It Shows |
|---------------|---------------|
| **Confusion Matrix** | Per-model TP/TN/FP/FN breakdown |
| **Cost vs. Accuracy** | Scatter plot — one point per model+params combo |
| **Accuracy by Complexity** | How each model degrades as scenario complexity increases |
| **FP/FN Rate Breakdown** | Model bias toward over-flagging vs. under-flagging |
| **Model Ranking Table** | Sortable by accuracy, F1, cost, or latency |
| **Cost-to-Achieve Threshold** | Cost needed to reach 90%, 95%, 99% accuracy per model |

The dashboard reads directly from Judged_Scenario_Files in S3 via Glue → Athena. Select a project from the dropdown and all visuals refresh.

---

## Getting Started

### Prerequisites

- AWS account with Bedrock model access enabled
- Node.js 18+ (frontend)
- Python 3.12+ (Fargate container)
- Docker (for building the Fargate image)
- AWS CDK or CLI (for infrastructure setup)

### Quick Setup

```bash
# 1. Clone the repo
git clone <repo-url> && cd TruePositive

# 2. Install frontend dependencies
cd frontend && npm install

# 3. Configure AWS
export AWS_REGION=us-east-1
export TRUEPOSITIVE_BUCKET=<your-bucket-name>

# 4. Deploy infrastructure (creates S3 bucket, Cognito, ECS cluster, etc.)
cd infra && npx cdk deploy

# 5. Build and push the Fargate container
cd fargate && docker build -t truepositive-eval . 
# Push to ECR (see infra output for repository URI)

# 6. Start the frontend
cd frontend && npm run dev
```

### Usage

1. **Create a project** — click "New Project" in the UI
2. **Upload policies** — drag Markdown files into the policies folder
3. **Configure** — edit `project.json` to set prompts and model configuration
4. **Generate scenarios** — select complexity parameters and trigger generation
5. **Run evaluation** — scenarios are judged by each configured model
6. **Analyze** — open the QuickSight dashboard, select your project

---

## Tech Stack

| Component | Technology |
|-----------|-----------|
| Frontend | React 18, TypeScript, Vite, TanStack Query, Tailwind CSS, AWS SDK v3 |
| Fargate Task | Python 3.12, boto3, asyncio, pydantic |
| Auth | Amazon Cognito Identity Pool |
| Storage | Amazon S3 (versioned) |
| AI | Amazon Bedrock (Converse API) |
| Analytics | AWS Glue, Amazon Athena, Amazon QuickSight |
| Logging | CloudWatch Logs (structured JSON) |
| IaC | AWS CDK (TypeScript) |
| Testing | Vitest + fast-check (frontend), pytest + Hypothesis (backend) |

---

## Development

```bash
# Frontend (with hot reload)
cd frontend && npm run dev

# Run frontend tests
cd frontend && npm test

# Run backend tests
cd fargate && pytest

# Run property-based tests
cd fargate && pytest tests/property/
cd frontend && npm test -- --run tests/property/
```

---

## License

[TBD]
