---
inclusion: fileMatch
fileMatchPattern: "**/*cdk*,**/*infra*,**/*stack*,**/cdk.json,**/bin/**,**/Dockerfile*,**/docker*"
description: "AWS CDK infrastructure definitions, ECS Fargate task config, IAM roles, and deployment"
---

# Infrastructure (AWS CDK)

## Overview

Minimal infrastructure — no backend API server. Just the resources needed for:
- Browser → AWS direct access (Cognito)
- Long-running compute (ECS Fargate)
- Data storage (S3)
- Analytics (Glue → Athena → QuickSight)

## AWS Resources

| Resource | Purpose |
|----------|---------|
| S3 Bucket | Sole data store, versioning enabled, CORS for browser |
| Cognito Identity Pool | Temporary AWS credentials for browser SPA |
| ECS Cluster (Fargate) | Long-running generation/evaluation tasks |
| ECR Repository | Docker image for Fargate tasks |
| CloudWatch Log Group | Structured JSON logs from Fargate |
| Glue Crawler | Crawl judged-scenarios/ for schema inference |
| Athena Workgroup | SQL queries over judged scenario data |
| QuickSight | Analytics dashboard |

## S3 Bucket Configuration

```typescript
const bucket = new s3.Bucket(this, "Data", {
  versioned: true,
  encryption: s3.BucketEncryption.S3_MANAGED,
  blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
  removalPolicy: RemovalPolicy.RETAIN,
  cors: [{
    allowedMethods: [HttpMethods.GET, HttpMethods.PUT, HttpMethods.POST, HttpMethods.DELETE, HttpMethods.HEAD],
    allowedOrigins: ["http://localhost:5173"],  // Add production domain
    allowedHeaders: ["*"],
    exposedHeaders: ["ETag", "x-amz-meta-*"],
  }],
});
```

## ECS Fargate Task Definition

```typescript
const taskDef = new ecs.FargateTaskDefinition(this, "EvalTask", {
  cpu: 1024,         // 1 vCPU
  memoryLimitMiB: 4096,  // 4 GB
});

taskDef.addContainer("eval", {
  image: ecs.ContainerImage.fromEcrRepository(repo),
  logging: ecs.LogDrivers.awsLogs({ streamPrefix: "truepositive" }),
  environment: {
    S3_BUCKET: bucket.bucketName,
    AWS_REGION: Stack.of(this).region,
  },
});
```

## IAM Roles

### Cognito Auth Role (Browser)
- `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`, `s3:ListBucket` on the data bucket
- `ecs:RunTask` on the ECS cluster
- `bedrock:ListFoundationModels`
- `ecs:DescribeTasks` (to check if task started)

### ECS Task Role (Fargate)
- `s3:GetObject`, `s3:PutObject` on the data bucket
- `bedrock:InvokeModel` (Converse API)
- `logs:CreateLogStream`, `logs:PutLogEvents`

## Fargate Task Invocation

The browser triggers Fargate tasks by calling ECS RunTask directly:

```typescript
import { ECSClient, RunTaskCommand } from "@aws-sdk/client-ecs";

await ecs.send(new RunTaskCommand({
  cluster: "truepositive",
  taskDefinition: "truepositive-eval",
  launchType: "FARGATE",
  networkConfiguration: { awsvpcConfiguration: { subnets: [...], assignPublicIp: "ENABLED" } },
  overrides: {
    containerOverrides: [{
      name: "eval",
      environment: [
        { name: "JOB_TYPE", value: "evaluate" },
        { name: "PROJECT_SLUG", value: projectSlug },
        { name: "JOB_ID", value: jobId },
        { name: "BATCH_ID", value: batchId },
      ],
    }],
  },
}));
```

## Deployment

```bash
cd infra
npx cdk synth     # Validate
npx cdk diff      # Preview changes
npx cdk deploy    # Deploy
```
