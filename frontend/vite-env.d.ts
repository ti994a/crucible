/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_AWS_REGION: string;
  readonly VITE_S3_BUCKET: string;
  readonly VITE_ECS_CLUSTER: string;
  readonly VITE_TASK_DEFINITION: string;
  readonly VITE_SUBNETS: string;
  readonly VITE_SECURITY_GROUPS: string;
  readonly VITE_COGNITO_IDENTITY_POOL_ID: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
