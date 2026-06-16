import { S3Client } from "@aws-sdk/client-s3";
import { ECSClient } from "@aws-sdk/client-ecs";
import { BedrockClient } from "@aws-sdk/client-bedrock";
import { getCognitoCredentials } from "./auth";

const region = import.meta.env.VITE_AWS_REGION;

/**
 * Lazily initialized credential provider.
 * Only calls getCognitoCredentials() on first use, not at module load time.
 * This prevents the app from crashing if env vars are not yet configured.
 */
let _credentials: ReturnType<typeof getCognitoCredentials> | null = null;

function getCredentials() {
  if (!_credentials) {
    _credentials = getCognitoCredentials();
  }
  return _credentials;
}

/**
 * Authenticated S3Client for browsing/reading/writing project data.
 */
export function getS3Client(): S3Client {
  return new S3Client({ region, credentials: getCredentials() });
}

/**
 * Authenticated ECSClient for triggering Fargate tasks.
 */
export function getECSClient(): ECSClient {
  return new ECSClient({ region, credentials: getCredentials() });
}

/**
 * Authenticated BedrockClient for listing foundation models.
 */
export function getBedrockClient(): BedrockClient {
  return new BedrockClient({ region, credentials: getCredentials() });
}
