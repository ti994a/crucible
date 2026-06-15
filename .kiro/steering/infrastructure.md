---
inclusion: fileMatch
fileMatchPattern: "**/*cdk*,**/*infra*,**/*stack*,**/cdk.json,**/bin/**"
---

# Infrastructure as Code (AWS CDK)

## CDK Standards

- Use **AWS CDK v2** with TypeScript
- Single stack for simplicity (split later only if needed)
- Use CDK constructs for all AWS resources — no raw CloudFormation

## Resources to Provision

### S3 Bucket
```typescript
const dataBucket = new s3.Bucket(this, "TruePositiveData", {
  bucketName: `truepositive-data-${account}-${region}`,
  versioned: true,                  // Critical: enables versioning for all artifacts
  encryption: s3.BucketEncryption.S3_MANAGED,
  blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
  removalPolicy: RemovalPolicy.RETAIN,
  cors: [{
    allowedMethods: [s3.HttpMethods.GET, s3.HttpMethods.PUT, s3.HttpMethods.POST, s3.HttpMethods.DELETE],
    allowedOrigins: ["*"],  // Tighten in production
    allowedHeaders: ["*"],
  }],
});
```

### Backend Compute
- **AWS Lambda** (for API handlers) or **ECS Fargate** (if long-running generation jobs exceed Lambda timeout)
- Consider: scenario generation can take minutes for large batches — Lambda's 15-min max may work, but Fargate is safer for very large jobs
- API Gateway (REST or HTTP API) fronting Lambda functions

### IAM Permissions
- Backend needs: `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`, `s3:ListBucket` on the data bucket
- Backend needs: `bedrock:InvokeModel`, `bedrock:Converse` on Bedrock
- Backend needs: `bedrock:ListFoundationModels` for model discovery
- Principle of least privilege — scope to specific bucket and model ARNs where possible

### Frontend Hosting
- S3 + CloudFront for static SPA hosting
- Or Amplify Hosting for simpler CI/CD

## CDK Project Structure

```
infra/
├── bin/
│   └── app.ts              # CDK app entry point
├── lib/
│   └── truepositive-stack.ts  # Main stack
├── cdk.json
├── tsconfig.json
└── package.json
```

## Environment Configuration

- Use CDK context or environment variables for:
  - AWS account/region
  - Bucket name prefix
  - Allowed CORS origins
  - Bedrock model access configuration

## Deployment

```bash
npx cdk synth     # Generate CloudFormation template
npx cdk diff      # Preview changes
npx cdk deploy    # Deploy to AWS
```

## Cost Considerations

- S3: minimal cost (storage + requests)
- Bedrock: primary cost driver — per-token pricing for generation and evaluation
- Lambda: pay-per-invocation, cost-effective for moderate usage
- No RDS/DynamoDB costs — by design
