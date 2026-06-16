# Crucible

**Domain-specific LLM evaluation platform built on Amazon Bedrock.**

|  |  |
|-------|-------|
| **Team Name** | GroundTruth |
| **Team Members** | Joseph DiMaggio, Elvis Presley |
| **Project Title** | Crucible — Domain-Specific LLM Evaluation Platform |
| **Category** | Multiple Domains |


## Executive Summary

Every organization deploying LLMs for structured judgment tasks faces the same unsolved problem: *which model should I use for my specific workload?* Generic benchmarks measure general reasoning — they do not predict how a model performs when judging whether a clinical note is correctly coded, whether a federal contract clause satisfies FAR requirements, or whether a corporate sustainability report meets GRI disclosure standards.

Crucible takes any structured policy/requirements catalog as input, generates complexity-stratified evaluation scenarios with embedded ground truth labels using the LLM-as-a-Judge methodology, runs them against any combination of Bedrock models, and produces data-driven cost/accuracy/latency analytics — enabling teams to make empirically grounded model selection decisions.

## Problem Statement

**Which LLM should I use for my specific compliance/judgment workload?**

Organizations deploying LLMs for structured judgment tasks (compliance review, policy auditing, medical coding, contract analysis) have no reliable way to answer this question. Generic benchmarks (MMLU, HellaSwag, HumanEval) measure general reasoning — they do not predict how a model performs when judging whether a clinical note is correctly coded, whether a federal contract clause satisfies FAR requirements, or whether a technical policy set is NIST-compliant.

The consequences of choosing a suboptimal model:
- **Over-spending**: Using an expensive model when a cheaper model achieves similar or improved accuracy/latency for the workload
- **Under-performing**: Using a cheap model that misses many critical compliance violations — creating legal, financial, or safety risk

There is no turnkey platform that takes your actual policies as input, generates realistic evaluation scenarios, runs them against multiple models, and produces data-driven cost/accuracy/latency data.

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

## Deployment

### Prerequisites

- AWS account with Bedrock model access enabled (request access to desired models in the Bedrock console)
- AWS CLI configured with credentials that have admin-level access
- Node.js 18+ and npm
- Python 3.12+
- Docker
- AWS CDK CLI: `npm install -g aws-cdk`

### Step 1: Deploy Infrastructure

```bash
cd infra
npm install
npx cdk bootstrap          # first time only, sets up CDK toolkit in your account
npx cdk deploy CrucibleStack --require-approval never
```

Note the stack outputs — you'll need `S3BucketName`, `CognitoIdentityPoolId`, `EcsClusterArn`, `TaskDefinitionArn`, and `EcrRepositoryUri`.

### Step 2: Deploy the Analytics Pipeline

```bash
npx cdk deploy CrucibleAnalyticsStack --require-approval never
```

### Step 3: Build and Push the Fargate Container

```bash
# Get the ECR repository URI from CDK output
ECR_URI=$(aws cloudformation describe-stacks --stack-name CrucibleStack \
  --query "Stacks[0].Outputs[?OutputKey=='EcrRepositoryUri'].OutputValue" --output text)

# Authenticate Docker to ECR
aws ecr get-login-password --region $AWS_REGION | \
  docker login --username AWS --password-stdin $ECR_URI

# Build and push
cd backend
docker build -t crucible-eval .
docker tag crucible-eval:latest $ECR_URI:latest
docker push $ECR_URI:latest
```

### Step 4: Configure and Build the Frontend

```bash
cd frontend
npm install
cp .env.example .env
```

Edit `.env` with the values from your CDK stack outputs:

```env
VITE_AWS_REGION=us-east-1
VITE_S3_BUCKET=<S3BucketName>
VITE_ECS_CLUSTER=<EcsClusterArn>
VITE_TASK_DEFINITION=<TaskDefinitionArn>
VITE_SUBNETS=<subnet-id-1,subnet-id-2>
VITE_SECURITY_GROUPS=<sg-id>
VITE_COGNITO_IDENTITY_POOL_ID=<CognitoIdentityPoolId>
```

**Networking note:** `VITE_SUBNETS` should be public subnets (the CDK uses `assignPublicIp: ENABLED`). If using private subnets, you'll need a NAT gateway for Bedrock access.

Build and serve:

```bash
npm run build         # outputs to dist/
npm run preview       # local preview at http://localhost:4173
```

For production hosting, deploy the `dist/` folder to S3 + CloudFront or AWS Amplify Hosting.

### Step 5: Deploy QuickSight Dashboard (Optional)

```bash
cd infra
npx cdk deploy CrucibleQuickSightStack \
  --context quicksightUsername=<your-quicksight-username> \
  --require-approval never
```

After deployment, trigger SPICE ingestion:

```bash
aws quicksight create-ingestion \
  --aws-account-id $(aws sts get-caller-identity --query Account --output text) \
  --data-set-id crucible-eval-dataset \
  --ingestion-id "initial-$(date +%s)"
```

---

## Testing the Deployed Solution

### Smoke Test Walkthrough

1. **Open the SPA** — verify you see the project list (Cognito credentials are obtained silently)

2. **Create a project** — click "New Project", enter a name. Confirm in S3:
   ```bash
   aws s3 ls s3://$VITE_S3_BUCKET/projects/<slug>/
   ```

3. **Upload policies** — go to the policies view, upload one or more `.md` files

4. **Author prompts** — open the Prompt Editor, write both a generation prompt and a judgment prompt, save each

5. **Trigger generation** — configure a small batch (3–5 scenarios), select a model (Nova Micro is cheapest for testing), trigger. Watch the Progress Dashboard update every 5 seconds. Confirm output:
   ```bash
   aws s3 ls s3://$VITE_S3_BUCKET/projects/<slug>/scenario-batches/
   ```

6. **Trigger evaluation** — add a judgment LLM, trigger against the generated batch. Monitor per-model progress. Confirm output:
   ```bash
   aws s3 ls s3://$VITE_S3_BUCKET/projects/<slug>/judged-scenarios/
   ```

7. **Verify analytics** — run the Glue Crawler and query Athena:
   ```bash
   aws glue start-crawler --name crucible-judged-scenarios-crawler
   # Wait ~1 minute, then:
   aws athena start-query-execution \
     --query-string "SELECT \"llm-judge\", COUNT(*) FROM crucible_eval.judged_scenarios GROUP BY \"llm-judge\"" \
     --work-group crucible-eval \
     --query-execution-context Database=crucible_eval
   ```

### Validation Checklist

| What | How to Verify |
|------|--------------|
| Auth | SPA loads without errors, S3 calls succeed |
| S3 versioning | `aws s3api list-object-versions --bucket <bucket> --prefix projects/<slug>/project.json` |
| ECS task launches | `aws ecs list-tasks --cluster crucible-eval` shows RUNNING during a job |
| Progress tracking | `watch -n5 "aws s3 cp s3://<bucket>/projects/<slug>/jobs/<job-id>/status.json -"` |
| Retry behavior | Check CloudWatch log group `/ecs/crucible-eval` for retry entries |
| Token accounting | In judged scenario files: `llm-judge-total-tokens == input + output` |
| Filename determinism | Same model+params+batch always produces the same filename |
| Schema conformance | All JSON files parseable, scenarios have exactly the expected fields |

### Cost Estimates for Testing

| Action | Approximate Cost |
|--------|-----------------|
| Generate 5 scenarios (Nova Micro) | ~$0.002 |
| Evaluate 5 scenarios × 1 model (Haiku) | ~$0.005 |
| ECS Fargate (1 vCPU, 4GB) | ~$0.04/hour |
| S3 storage | Negligible for testing |
| Athena queries | ~$5 per TB scanned (test data is tiny) |

Start small — 3–5 scenarios, one cheap model — then scale up once everything works.

---

## Usage

1. **Create a project** — click "New Project" in the UI
2. **Upload policies** — drag Markdown files into the policies folder
3. **Author prompts** — write your generation and judgment prompts in the Prompt Editor
4. **Generate scenarios** — configure complexity parameters and trigger generation
5. **Run evaluation** — select one or more judgment LLMs with per-model parameters
6. **Analyze** — open the QuickSight dashboard, select your project from the dropdown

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

# Run frontend tests (44 tests — unit + property-based)
cd frontend && npm test

# Run backend tests (160 tests — unit + property-based)
cd backend && python -m pytest

# Run only property-based tests
cd backend && python -m pytest -k "properties"
cd frontend && npx vitest --run src/lib/__tests__/*.property.test.ts
```

---

## ROI Framework

### Direct Cost Savings

| Scenario | Before Crucible | After Crucible | Savings |
|----------|----------------|----------------|---------|
| Model selection (per workload) | 2-4 weeks manual evaluation | 2-4 hours automated | **90% time reduction** |
| Over-provisioning (annual - will vary) | Premier frontier model: ~$120K/yr | Right-sized per workload: ~$40K/yr | **$80K/yr** |
| Compliance failures | 1 missed violation = $50K penalty | Empirical accuracy data before deployment | **Risk mitigation** |
| Re-evaluation on model updates | Manual re-run: 1 week | Automated re-run: same day | **Continuous optimization** |

### Value Drivers

1. **Empirical model selection**: Replace gut-feel decisions with data. Know that Model A achieves 96% accuracy at $0.003/judgment while Model B achieves 94% at $0.008 — then decide based on your risk tolerance.

2. **Continuous cost optimization**: As Bedrock adds new models, re-evaluate your workload in hours rather than weeks. Catch when a cheaper model matches your accuracy threshold.

3. **Compliance confidence**: Before deploying an LLM judge to production, know its false positive and false negative rates on your exact policy set. Present quantified accuracy metrics to compliance officers and auditors.

4. **Team velocity**: Self-service platform — domain experts can run evaluations without ML engineering support. No custom code needed.

### Platform Operating Cost

| Component | Monthly Cost (light usage) | Monthly Cost (heavy usage) |
|-----------|---------------------------|---------------------------|
| S3 storage | < $1 | < $5 |
| ECS Fargate | ~$2 (10 job-hours) | ~$20 (100 job-hours) |
| Bedrock invocations | ~$50 (testing) | ~$500 (production evals) |
| Athena queries | < $1 | < $5 |
| QuickSight | $18/user/month | $18/user/month |
| **Total** | **~$72/month** | **~$548/month** |

The platform easily pays for itself if it prevents even a suboptimal model selection.

---

## Compliance Considerations

### Data Handling

- **No data leaves AWS**: All processing happens within your AWS boundary
- **S3 versioning enabled**: Full audit trail of all configuration changes, policy updates, and prompt modifications — every version is retained
- **No external API calls**: The platform uses only AWS managed services; no data sent to third-party endpoints
- **Encryption at rest**: S3 default encryption (AES-256 or KMS) covers all stored artifacts
- **Encryption in transit**: All calls use TLS 1.2+

### Access Control

- **Cognito Identity Pool**: Issues scoped, temporary AWS credentials (15-minute to 1-hour expiry)
- **IAM least privilege**: Cognito authenticated role grants only S3 bucket access, ECS RunTask, and Bedrock ListFoundationModels — nothing else
- **ECS task role isolation**: Fargate containers can only access the evaluation S3 bucket and Bedrock InvokeModel — no cross-account access
- **Current limitation**: Single-user/single-team design (no per-user isolation). Multi-tenancy deferred to future iteration. Not suitable for environments requiring per-user data segregation today.

### Regulatory Alignment

- **SOC 2**: All underlying AWS services are SOC 2 Type II certified
- **HIPAA**: If evaluating healthcare policies (ICD-10, clinical notes), ensure the AWS account has a BAA in place. Bedrock data is not used for model training.
- **FedRAMP**: Available for GovCloud regions if evaluating federal workloads (NIST, FAR, DFARS)
- **GDPR**: No PII stored by default — evaluation scenarios are synthetic. If real data is uploaded as policies, standard S3 data handling applies.

### Audit Trail

- All job executions logged to CloudWatch with structured JSON (job ID, model, scenario, tokens, latency)
- S3 versioning provides complete history of configuration and prompt changes
- Judged scenario files include full provenance: model ID, temperature, timestamp, token counts per invocation
- QuickSight dashboards provide visual evidence for model selection decisions — suitable for audit documentation

### Responsible AI

- The platform generates **synthetic** evaluation scenarios — no real customer/patient/citizen data is used in testing
- Ground truth labels are LLM-generated (not human-verified) — results should be validated by domain experts before production decisions
- The platform measures model performance but does not make deployment decisions automatically — humans remain in the loop
- False positive and false negative rate visibility enables identification of model bias (over-flagging vs. under-flagging) before deployment
