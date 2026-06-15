---
inclusion: fileMatch
fileMatchPattern: "**/*s3*,**/*storage*,**/*project*,**/*upload*,**/*file*"
description: "S3 storage patterns, file naming conventions, read/write helpers, and CORS configuration"
---

# S3 Storage Standards

## S3 is the Single Source of Truth

No database. All data lives in S3 as structured JSON or Markdown. S3 versioning provides history.

## Python (Fargate)

```python
import boto3
import json

s3 = boto3.client("s3")

def read_json(bucket: str, key: str) -> dict:
    response = s3.get_object(Bucket=bucket, Key=key)
    return json.loads(response["Body"].read().decode("utf-8"))

def write_json(bucket: str, key: str, data: dict) -> None:
    s3.put_object(
        Bucket=bucket,
        Key=key,
        Body=json.dumps(data, indent=2),
        ContentType="application/json",
    )
```

## JavaScript (Browser)

```typescript
import { S3Client, GetObjectCommand, PutObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";

const s3 = new S3Client({ region: "us-east-1", credentials });

// List folder
const response = await s3.send(new ListObjectsV2Command({
  Bucket: bucket,
  Prefix: `projects/${slug}/`,
  Delimiter: "/",
}));

// Read file
const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
const body = await obj.Body?.transformToString();

// Write file
await s3.send(new PutObjectCommand({
  Bucket: bucket,
  Key: key,
  Body: JSON.stringify(data, null, 2),
  ContentType: "application/json",
}));
```

## File Naming Conventions

| Artifact | Pattern |
|----------|---------|
| Project config | `projects/<slug>/project.json` |
| Policy file | `projects/<slug>/policies/<filename>.md` |
| Scenario batch | `projects/<slug>/scenario-batches/<uuid>.json` |
| Batch metadata | `projects/<slug>/scenario-batches/<uuid>.meta.json` |
| Judged scenarios | `projects/<slug>/judged-scenarios/<batch-id>__<model-id>__<temp>__<params-hash>.json` |
| Job status | `projects/<slug>/jobs/<job-id>/status.json` |

## Project Slug Rules

- Derived from project name, kebab-case
- Lowercase alphanumeric + hyphens only
- Must be unique across all projects
- Check for collisions via ListObjectsV2 before creating

## CORS (required for browser access)

Bucket must have CORS configured to allow browser requests from the frontend origin.

## Error Handling

- `NoSuchKey` → return 404
- `AccessDenied` → propagate as permission error
- Write failures → retry with backoff, fail job if unreachable
- Always validate JSON before writing
