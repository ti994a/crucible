---
inclusion: fileMatch
fileMatchPattern: "**/*.py,**/Dockerfile,**/requirements.txt,**/pyproject.toml,**/fargate/**"
description: "Python Fargate container standards: logging, error handling, progress tracking, concurrency, validation"
---

# Python Fargate Task Standards

## Overview

The Fargate task is a Python 3.12 container that handles long-running generation and evaluation jobs. It reads from S3, calls Bedrock, and writes results back to S3.

## Project Structure

```
fargate/
├── src/
│   ├── __init__.py
│   ├── main.py              # Entrypoint — reads env vars, dispatches to job type
│   ├── generator.py         # Scenario generation logic
│   ├── evaluator.py         # Evaluation execution logic
│   ├── scorer.py            # Scoring logic
│   ├── models.py            # Pydantic data models
│   ├── s3_client.py         # S3 read/write helpers
│   ├── bedrock_client.py    # Bedrock Converse API wrapper with retry
│   ├── progress.py          # Progress tracking (write status.json)
│   └── logger.py            # Structured JSON logger
├── tests/
│   ├── unit/
│   ├── property/
│   ├── integration/
│   └── e2e/
├── Dockerfile
├── pyproject.toml
└── requirements.txt
```

## Entrypoint

The container reads job configuration from environment variables:

```python
# main.py
import os
from src.generator import run_generation
from src.evaluator import run_evaluation

JOB_TYPE = os.environ["JOB_TYPE"]       # "generate" or "evaluate"
PROJECT_SLUG = os.environ["PROJECT_SLUG"]
JOB_ID = os.environ["JOB_ID"]
S3_BUCKET = os.environ["S3_BUCKET"]
BATCH_ID = os.environ.get("BATCH_ID")  # Required for evaluate

if JOB_TYPE == "generate":
    run_generation(S3_BUCKET, PROJECT_SLUG, JOB_ID)
elif JOB_TYPE == "evaluate":
    run_evaluation(S3_BUCKET, PROJECT_SLUG, JOB_ID, BATCH_ID)
```

## Logging

Use structured JSON logging to stdout (captured by awslogs driver → CloudWatch):

```python
import json
import sys
from datetime import datetime, timezone

def log(level: str, message: str, **kwargs):
    entry = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "level": level,
        "jobId": os.environ.get("JOB_ID", "unknown"),
        "message": message,
        **kwargs,
    }
    print(json.dumps(entry), file=sys.stdout, flush=True)
```

**Always log:**
- Job start (with full config)
- Job end (with summary stats)
- Each scenario invocation start/end (with scenario-id, model-id)
- Each retry attempt (with attempt number, delay, error type)
- Each failure (with full error context)
- Progress writes to S3

**Always include** `jobId` as a correlation field. For evaluation, also include `scenarioId` and `modelId`.

## Error Handling

```python
import asyncio
import random

async def invoke_with_retry(client, params, max_retries=3):
    for attempt in range(max_retries + 1):
        try:
            response = client.converse(**params)
            return response
        except (client.exceptions.ThrottlingException,
                client.exceptions.ServiceUnavailableException) as e:
            if attempt == max_retries:
                log("ERROR", "Max retries exceeded", error=str(e), attempt=attempt)
                raise
            delay = (2 ** attempt) + random.uniform(0, 0.5)
            log("WARN", "Retrying after error", error=str(e), attempt=attempt, delay=delay)
            await asyncio.sleep(delay)
        except Exception as e:
            log("ERROR", "Non-retryable error", error=str(e))
            raise
```

**Rules:**
- Bedrock throttling/5xx → retry with exponential backoff + jitter (max 3)
- Bedrock 4xx (non-throttle) → log, record failure, skip scenario, continue
- S3 write failure → retry 3 times, then fail the job
- Invalid Bedrock response → log raw response, record as failure, continue
- Unhandled exception → catch at top level, write `status: "failed"` to S3, log traceback

## Progress Tracking

Write `status.json` to S3 every 5 seconds:

```python
import time
import threading

class ProgressTracker:
    def __init__(self, s3_client, bucket, project_slug, job_id, total):
        self.s3 = s3_client
        self.key = f"projects/{project_slug}/jobs/{job_id}/status.json"
        self.bucket = bucket
        self.total = total
        self.completed = 0
        self.failed = 0
        self.started_at = time.time()
        self._start_writer()

    def _start_writer(self):
        def write_loop():
            while not self._done:
                self._write()
                time.sleep(5)
        self._done = False
        self._thread = threading.Thread(target=write_loop, daemon=True)
        self._thread.start()

    def _write(self):
        status = {
            "jobId": os.environ["JOB_ID"],
            "status": "running",
            "totalScenarios": self.total,
            "completedScenarios": self.completed,
            "failedScenarios": self.failed,
            "elapsedSeconds": time.time() - self.started_at,
        }
        self.s3.put_object(Bucket=self.bucket, Key=self.key, Body=json.dumps(status))

    def complete(self):
        self._done = True
        # Write final status
```

## Concurrency

Use `asyncio.Semaphore` for parallel Bedrock calls:

```python
semaphore = asyncio.Semaphore(5)  # 5 concurrent calls per model

async def evaluate_scenario(scenario):
    async with semaphore:
        return await invoke_with_retry(client, build_params(scenario))
```

## Validation

Use Pydantic for all data validation:

```python
from pydantic import BaseModel, Field, model_validator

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
```

## Dockerfile

```dockerfile
FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY src/ src/
CMD ["python", "-m", "src.main"]
```
