import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": "/src",
    },
  },
  test: {
    environment: "node",
    env: {
      VITE_AWS_REGION: "us-east-1",
      VITE_S3_BUCKET: "test-bucket",
      VITE_ECS_CLUSTER: "test-cluster",
      VITE_TASK_DEFINITION: "test-task-def",
      VITE_SUBNETS: "subnet-123",
      VITE_SECURITY_GROUPS: "sg-123",
      VITE_COGNITO_IDENTITY_POOL_ID: "us-east-1:test-pool-id",
    },
  },
});
