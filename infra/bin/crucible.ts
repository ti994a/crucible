#!/usr/bin/env node
import "source-map-support/register";
import * as cdk from "aws-cdk-lib";
import { CrucibleStack } from "../lib/crucible-stack";
import { AnalyticsStack } from "../lib/analytics-stack";
import { QuickSightStack } from "../lib/quicksight-stack";

const app = new cdk.App();

const mainStack = new CrucibleStack(app, "CrucibleStack", {
  description: "Crucible LLM Evaluation Platform infrastructure",
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION,
  },
});

const analyticsStack = new AnalyticsStack(app, "CrucibleAnalyticsStack", {
  description: "Crucible analytics pipeline (Glue, Athena, pricing data)",
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION,
  },
  evalBucket: mainStack.evalBucket,
});

new QuickSightStack(app, "CrucibleQuickSightStack", {
  description:
    "Crucible QuickSight dashboard (DataSource, DataSet, Dashboard)",
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION,
  },
  athenaWorkgroupName: analyticsStack.athenaWorkgroup.name,
});
