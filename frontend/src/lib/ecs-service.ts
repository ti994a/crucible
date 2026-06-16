import { RunTaskCommand } from "@aws-sdk/client-ecs";
import { getECSClient } from "./aws-clients";

const cluster = import.meta.env.VITE_ECS_CLUSTER;
const taskDefinition = import.meta.env.VITE_TASK_DEFINITION;
const subnets = import.meta.env.VITE_SUBNETS;
const securityGroups = import.meta.env.VITE_SECURITY_GROUPS;
const s3Bucket = import.meta.env.VITE_S3_BUCKET;

export interface TriggerGenerationParams {
  projectSlug: string;
  jobId: string;
  batchId: string;
  policiesPerScenario: number;
  scenarioLength: "short" | "medium" | "long";
  batchSize: number;
  compliantRatio: number;
  generationLlm: string;
}

export interface TriggerEvaluationParams {
  projectSlug: string;
  jobId: string;
  batchId: string;
}

/**
 * Triggers an ECS Fargate task for scenario generation.
 * Passes batch configuration as environment variable overrides.
 */
export async function triggerGenerationTask(
  params: TriggerGenerationParams
): Promise<void> {
  const ecs = getECSClient();

  await ecs.send(
    new RunTaskCommand({
      cluster,
      taskDefinition,
      launchType: "FARGATE",
      networkConfiguration: {
        awsvpcConfiguration: {
          subnets: subnets.split(","),
          securityGroups: securityGroups.split(","),
          assignPublicIp: "ENABLED",
        },
      },
      overrides: {
        containerOverrides: [
          {
            name: "evaluator",
            environment: [
              { name: "JOB_TYPE", value: "generate" },
              { name: "PROJECT_SLUG", value: params.projectSlug },
              { name: "JOB_ID", value: params.jobId },
              { name: "BATCH_ID", value: params.batchId },
              { name: "S3_BUCKET", value: s3Bucket },
              {
                name: "POLICIES_PER_SCENARIO",
                value: String(params.policiesPerScenario),
              },
              { name: "SCENARIO_LENGTH", value: params.scenarioLength },
              { name: "BATCH_SIZE", value: String(params.batchSize) },
              { name: "COMPLIANT_RATIO", value: String(params.compliantRatio) },
              { name: "GENERATION_LLM", value: params.generationLlm },
            ],
          },
        ],
      },
    })
  );
}

/**
 * Triggers an ECS Fargate task for evaluation execution.
 */
export async function triggerEvaluationTask(
  params: TriggerEvaluationParams
): Promise<void> {
  const ecs = getECSClient();

  await ecs.send(
    new RunTaskCommand({
      cluster,
      taskDefinition,
      launchType: "FARGATE",
      networkConfiguration: {
        awsvpcConfiguration: {
          subnets: subnets.split(","),
          securityGroups: securityGroups.split(","),
          assignPublicIp: "ENABLED",
        },
      },
      overrides: {
        containerOverrides: [
          {
            name: "evaluator",
            environment: [
              { name: "JOB_TYPE", value: "evaluate" },
              { name: "PROJECT_SLUG", value: params.projectSlug },
              { name: "JOB_ID", value: params.jobId },
              { name: "BATCH_ID", value: params.batchId },
              { name: "S3_BUCKET", value: s3Bucket },
            ],
          },
        ],
      },
    })
  );
}
