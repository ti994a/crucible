---
inclusion: fileMatch
fileMatchPattern: "**/*bedrock*,**/*evaluator*,**/*generator*,**/*scorer*,**/models*,**/*converse*"
description: "Amazon Bedrock Converse API usage, retry patterns, model-specific parameters, and concurrency"
---

# Amazon Bedrock Integration Standards

## Converse API Usage

Always use the **Bedrock Converse API** — unified interface across all model providers.

### Python (Fargate task)

```python
import boto3

client = boto3.client("bedrock-runtime", region_name="us-east-1")

response = client.converse(
    modelId="us.anthropic.claude-sonnet-4-20250514-v1:0",
    messages=[{"role": "user", "content": [{"text": prompt}]}],
    inferenceConfig={
        "temperature": 0.0,
        "maxTokens": 4096,
        "topP": 1.0,
    },
)
```

### JavaScript (Browser — model listing only)

```typescript
import { BedrockClient, ListFoundationModelsCommand } from "@aws-sdk/client-bedrock";

const client = new BedrockClient({ region: "us-east-1", credentials });
const models = await client.send(new ListFoundationModelsCommand({}));
```

## Model ID Format

Use full regional format: `us.<provider>.<model-name>-<version>`

## Token Counting

From Converse response: `response["usage"]["inputTokens"]` and `response["usage"]["outputTokens"]`

Map to schema fields:
- `inputTokens` → `llm-judge-input-tokens`
- `outputTokens` → `llm-judge-output-tokens`
- Sum → `llm-judge-total-tokens`

## Error Handling and Retries

```python
import asyncio
import random

async def invoke_with_retry(client, params, max_retries=3):
    for attempt in range(max_retries + 1):
        try:
            return client.converse(**params)
        except client.exceptions.ThrottlingException:
            if attempt == max_retries:
                raise
            delay = (2 ** attempt) + random.uniform(0, 0.5)
            await asyncio.sleep(delay)
        except client.exceptions.ServiceUnavailableException:
            if attempt == max_retries:
                raise
            delay = (2 ** attempt) + random.uniform(0, 0.5)
            await asyncio.sleep(delay)
```

- Max 3 retries with exponential backoff + jitter
- Log every retry attempt with attempt number and delay
- Record failures and continue processing remaining scenarios

## Model-Specific Parameters

Use `additionalModelRequestFields` for non-standard params:

```python
response = client.converse(
    modelId="us.amazon.nova-pro-v1:0",
    messages=[...],
    inferenceConfig={"temperature": 0.0, "maxTokens": 4096},
    additionalModelRequestFields={"extendedThinking": {"enabled": True}},
)
```

Record these in `llm-judge-params` field of the Judged_Scenario_Schema.

## Concurrency

- Use `asyncio.Semaphore` to cap concurrent Bedrock calls per model
- Default: 5 concurrent calls per model (configurable)
- Track in-flight requests to avoid account-level quota exhaustion
