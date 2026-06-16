import * as cdk from "aws-cdk-lib";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as iam from "aws-cdk-lib/aws-iam";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as logs from "aws-cdk-lib/aws-logs";
import { Construct } from "constructs";

export class CrucibleStack extends cdk.Stack {
  /** The S3 bucket for evaluation data — exposed for cross-stack references */
  public readonly evalBucket: s3.Bucket;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // ─── S3 Bucket ──────────────────────────────────────────────────────────────
    const evalBucket = new s3.Bucket(this, "EvalBucket", {
      bucketName: cdk.PhysicalName.GENERATE_IF_NEEDED,
      versioned: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      cors: [
        {
          allowedHeaders: ["*"],
          allowedMethods: [
            s3.HttpMethods.GET,
            s3.HttpMethods.PUT,
            s3.HttpMethods.POST,
            s3.HttpMethods.DELETE,
            s3.HttpMethods.HEAD,
          ],
          allowedOrigins: ["*"],
          exposedHeaders: [
            "ETag",
            "x-amz-version-id",
            "x-amz-request-id",
          ],
          maxAge: 3600,
        },
      ],
    });

    this.evalBucket = evalBucket;

    // ─── CloudWatch Log Group ───────────────────────────────────────────────────
    const logGroup = new logs.LogGroup(this, "EvalLogGroup", {
      logGroupName: "/ecs/crucible-eval",
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // ─── ECR Repository ─────────────────────────────────────────────────────────
    const ecrRepo = new ecr.Repository(this, "EvalEcrRepo", {
      repositoryName: "crucible-eval",
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      emptyOnDelete: true,
    });

    // ─── ECS Cluster ────────────────────────────────────────────────────────────
    const cluster = new ecs.Cluster(this, "EvalCluster", {
      clusterName: "crucible-eval",
      enableFargateCapacityProviders: true,
    });

    // ─── ECS Task Execution Role ────────────────────────────────────────────────
    const ecsExecutionRole = new iam.Role(this, "EcsExecutionRole", {
      assumedBy: new iam.ServicePrincipal("ecs-tasks.amazonaws.com"),
      description: "ECS task execution role for Crucible eval tasks",
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName(
          "service-role/AmazonECSTaskExecutionRolePolicy"
        ),
      ],
    });

    // Grant ECR pull access
    ecrRepo.grantPull(ecsExecutionRole);

    // Grant CloudWatch Logs write access
    logGroup.grantWrite(ecsExecutionRole);

    // ─── ECS Task Role ──────────────────────────────────────────────────────────
    const ecsTaskRole = new iam.Role(this, "EcsTaskRole", {
      assumedBy: new iam.ServicePrincipal("ecs-tasks.amazonaws.com"),
      description: "ECS task role for Crucible eval container workloads",
    });

    // S3 access for the eval bucket
    evalBucket.grantReadWrite(ecsTaskRole);

    // Bedrock InvokeModel access
    ecsTaskRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"],
        resources: ["*"],
      })
    );

    // CloudWatch Logs access
    logGroup.grantWrite(ecsTaskRole);

    // ─── ECS Task Definition ────────────────────────────────────────────────────
    const taskDefinition = new ecs.FargateTaskDefinition(
      this,
      "EvalTaskDefinition",
      {
        family: "crucible-eval",
        cpu: 1024, // 1 vCPU
        memoryLimitMiB: 4096, // 4 GB
        executionRole: ecsExecutionRole,
        taskRole: ecsTaskRole,
      }
    );

    taskDefinition.addContainer("evaluator", {
      image: ecs.ContainerImage.fromEcrRepository(ecrRepo, "latest"),
      logging: ecs.LogDrivers.awsLogs({
        logGroup: logGroup,
        streamPrefix: "eval",
      }),
      environment: {
        S3_BUCKET: evalBucket.bucketName,
      },
    });

    // ─── Cognito Identity Pool ──────────────────────────────────────────────────
    const identityPool = new cognito.CfnIdentityPool(this, "EvalIdentityPool", {
      identityPoolName: "CrucibleEvalPool",
      allowUnauthenticatedIdentities: false,
    });

    // ─── Cognito Authenticated Role ─────────────────────────────────────────────
    const cognitoAuthRole = new iam.Role(this, "CognitoAuthRole", {
      assumedBy: new iam.FederatedPrincipal(
        "cognito-identity.amazonaws.com",
        {
          StringEquals: {
            "cognito-identity.amazonaws.com:aud": identityPool.ref,
          },
          "ForAnyValue:StringLike": {
            "cognito-identity.amazonaws.com:amr": "authenticated",
          },
        },
        "sts:AssumeRoleWithWebIdentity"
      ),
      description:
        "IAM role for authenticated Cognito users in Crucible platform",
    });

    // S3 access
    evalBucket.grantReadWrite(cognitoAuthRole);

    // ECS RunTask permission
    cognitoAuthRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["ecs:RunTask"],
        resources: [taskDefinition.taskDefinitionArn],
      })
    );

    // Allow passing the task and execution roles when running the task
    cognitoAuthRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["iam:PassRole"],
        resources: [ecsTaskRole.roleArn, ecsExecutionRole.roleArn],
      })
    );

    // Bedrock ListFoundationModels permission
    cognitoAuthRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["bedrock:ListFoundationModels"],
        resources: ["*"],
      })
    );

    // ─── Identity Pool Role Attachment ──────────────────────────────────────────
    new cognito.CfnIdentityPoolRoleAttachment(
      this,
      "IdentityPoolRoleAttachment",
      {
        identityPoolId: identityPool.ref,
        roles: {
          authenticated: cognitoAuthRole.roleArn,
        },
      }
    );

    // ─── CDK Outputs ────────────────────────────────────────────────────────────
    new cdk.CfnOutput(this, "S3BucketName", {
      value: evalBucket.bucketName,
      description: "S3 bucket name for evaluation data",
      exportName: "Crucible-S3BucketName",
    });

    new cdk.CfnOutput(this, "S3BucketArn", {
      value: evalBucket.bucketArn,
      description: "S3 bucket ARN",
      exportName: "Crucible-S3BucketArn",
    });

    new cdk.CfnOutput(this, "CognitoIdentityPoolId", {
      value: identityPool.ref,
      description: "Cognito Identity Pool ID",
      exportName: "Crucible-CognitoIdentityPoolId",
    });

    new cdk.CfnOutput(this, "EcsClusterArn", {
      value: cluster.clusterArn,
      description: "ECS Cluster ARN",
      exportName: "Crucible-EcsClusterArn",
    });

    new cdk.CfnOutput(this, "EcsClusterName", {
      value: cluster.clusterName,
      description: "ECS Cluster name",
      exportName: "Crucible-EcsClusterName",
    });

    new cdk.CfnOutput(this, "TaskDefinitionArn", {
      value: taskDefinition.taskDefinitionArn,
      description: "ECS Task Definition ARN",
      exportName: "Crucible-TaskDefinitionArn",
    });

    new cdk.CfnOutput(this, "EcrRepositoryUri", {
      value: ecrRepo.repositoryUri,
      description: "ECR Repository URI",
      exportName: "Crucible-EcrRepositoryUri",
    });

    new cdk.CfnOutput(this, "EcrRepositoryArn", {
      value: ecrRepo.repositoryArn,
      description: "ECR Repository ARN",
      exportName: "Crucible-EcrRepositoryArn",
    });

    new cdk.CfnOutput(this, "LogGroupName", {
      value: logGroup.logGroupName,
      description: "CloudWatch Log Group name",
      exportName: "Crucible-LogGroupName",
    });

    new cdk.CfnOutput(this, "LogGroupArn", {
      value: logGroup.logGroupArn,
      description: "CloudWatch Log Group ARN",
      exportName: "Crucible-LogGroupArn",
    });

    new cdk.CfnOutput(this, "CognitoAuthRoleArn", {
      value: cognitoAuthRole.roleArn,
      description: "Cognito authenticated user IAM role ARN",
      exportName: "Crucible-CognitoAuthRoleArn",
    });

    new cdk.CfnOutput(this, "EcsTaskRoleArn", {
      value: ecsTaskRole.roleArn,
      description: "ECS task role ARN",
      exportName: "Crucible-EcsTaskRoleArn",
    });

    new cdk.CfnOutput(this, "EcsExecutionRoleArn", {
      value: ecsExecutionRole.roleArn,
      description: "ECS execution role ARN",
      exportName: "Crucible-EcsExecutionRoleArn",
    });
  }
}
