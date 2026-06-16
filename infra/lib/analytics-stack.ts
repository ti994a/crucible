import * as cdk from "aws-cdk-lib";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as s3deploy from "aws-cdk-lib/aws-s3-deployment";
import * as glue from "aws-cdk-lib/aws-glue";
import * as athena from "aws-cdk-lib/aws-athena";
import * as iam from "aws-cdk-lib/aws-iam";
import { Construct } from "constructs";
import * as path from "path";
import * as fs from "fs";

export interface AnalyticsStackProps extends cdk.StackProps {
  /** The S3 bucket containing evaluation data (from CrucibleStack) */
  evalBucket: s3.IBucket;
}

/**
 * Analytics stack for Crucible Eval Platform.
 *
 * Sets up the data pipeline: S3 judged-scenarios → Glue Crawler → Glue Data Catalog → Athena → QuickSight.
 * Also deploys the Bedrock pricing reference table for cost computation.
 */
export class AnalyticsStack extends cdk.Stack {
  public readonly glueDatabase: glue.CfnDatabase;
  public readonly glueTable: glue.CfnTable;
  public readonly glueCrawler: glue.CfnCrawler;
  public readonly athenaWorkgroup: athena.CfnWorkGroup;
  public readonly athenaResultsBucket: s3.Bucket;

  constructor(scope: Construct, id: string, props: AnalyticsStackProps) {
    super(scope, id, props);

    const { evalBucket } = props;

    // ─── Athena Results Bucket ────────────────────────────────────────────────
    this.athenaResultsBucket = new s3.Bucket(this, "AthenaResultsBucket", {
      bucketName: cdk.PhysicalName.GENERATE_IF_NEEDED,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
      lifecycleRules: [
        {
          expiration: cdk.Duration.days(30),
          id: "DeleteAthenaResultsAfter30Days",
        },
      ],
    });

    // ─── Deploy Pricing Reference CSV to Eval Bucket ──────────────────────────
    new s3deploy.BucketDeployment(this, "PricingDataDeployment", {
      sources: [s3deploy.Source.asset(path.join(__dirname, "..", "data"))],
      destinationBucket: evalBucket,
      destinationKeyPrefix: "reference-data/pricing",
    });

    // ─── Glue Database ────────────────────────────────────────────────────────
    this.glueDatabase = new glue.CfnDatabase(this, "EvalDatabase", {
      catalogId: this.account,
      databaseInput: {
        name: "crucible_eval",
        description:
          "Crucible evaluation platform data catalog - judged scenarios and reference data",
      },
    });

    // ─── Glue Table for Judged Scenarios ──────────────────────────────────────
    this.glueTable = new glue.CfnTable(this, "JudgedScenariosTable", {
      catalogId: this.account,
      databaseName: "crucible_eval",
      tableInput: {
        name: "judged_scenarios",
        description:
          "Judged scenario evaluation results from LLM judge models",
        tableType: "EXTERNAL_TABLE",
        parameters: {
          classification: "json",
          "projection.enabled": "true",
          "projection.project_slug.type": "injected",
          "storage.location.template": `s3://${evalBucket.bucketName}/projects/\${project_slug}/judged-scenarios/`,
        },
        partitionKeys: [
          {
            name: "project_slug",
            type: "string",
            comment: "Project identifier (partition key)",
          },
        ],
        storageDescriptor: {
          location: `s3://${evalBucket.bucketName}/projects/`,
          inputFormat: "org.apache.hadoop.mapred.TextInputFormat",
          outputFormat:
            "org.apache.hadoop.hive.ql.io.HiveIgnoreKeyTextOutputFormat",
          serdeInfo: {
            serializationLibrary: "org.openx.data.jsonserde.JsonSerDe",
            parameters: {
              "serialization.format": "1",
              "paths":
                "scenario-id,scenario-detail,is-compliant,non-compliant-reason,judged-status,judged-compliant,judged-compliant-reason,llm-judge-input-tokens,llm-judge-output-tokens,llm-judge-total-tokens,llm-judge-latency-ms,judged-dtm,llm-judge,llm-judge-temp,llm-judge-params",
            },
          },
          columns: [
            { name: "scenario-id", type: "string", comment: "Unique scenario identifier" },
            { name: "scenario-detail", type: "string", comment: "Scenario narrative text" },
            { name: "is-compliant", type: "boolean", comment: "Ground truth compliance label" },
            { name: "non-compliant-reason", type: "string", comment: "Explanation of non-compliance (empty for compliant)" },
            { name: "judged-status", type: "string", comment: "Invocation status: success or failed" },
            { name: "judged-compliant", type: "boolean", comment: "LLM predicted compliance label" },
            { name: "judged-compliant-reason", type: "string", comment: "LLM reasoning for judgment" },
            { name: "llm-judge-input-tokens", type: "int", comment: "Input token count" },
            { name: "llm-judge-output-tokens", type: "int", comment: "Output token count" },
            { name: "llm-judge-total-tokens", type: "int", comment: "Total token count (input + output)" },
            { name: "llm-judge-latency-ms", type: "int", comment: "Response latency in milliseconds" },
            { name: "judged-dtm", type: "string", comment: "ISO 8601 judgment timestamp" },
            { name: "llm-judge", type: "string", comment: "Model identifier used for judgment" },
            { name: "llm-judge-temp", type: "double", comment: "Temperature parameter used" },
            { name: "llm-judge-params", type: "string", comment: "JSON string of additional model params" },
          ],
        },
      },
    });

    this.glueTable.addDependency(this.glueDatabase);

    // ─── Glue Table for Bedrock Pricing Reference ─────────────────────────────
    const pricingTable = new glue.CfnTable(this, "PricingReferenceTable", {
      catalogId: this.account,
      databaseName: "crucible_eval",
      tableInput: {
        name: "bedrock_pricing",
        description:
          "Bedrock model pricing reference for cost computation (input/output per 1K tokens)",
        tableType: "EXTERNAL_TABLE",
        parameters: {
          classification: "csv",
          "skip.header.line.count": "1",
        },
        storageDescriptor: {
          location: `s3://${evalBucket.bucketName}/reference-data/pricing/`,
          inputFormat: "org.apache.hadoop.mapred.TextInputFormat",
          outputFormat:
            "org.apache.hadoop.hive.ql.io.HiveIgnoreKeyTextOutputFormat",
          serdeInfo: {
            serializationLibrary:
              "org.apache.hadoop.hive.serde2.OpenCSVSerde",
            parameters: {
              separatorChar: ",",
              quoteChar: '"',
            },
          },
          columns: [
            { name: "model_id", type: "string", comment: "Bedrock model identifier" },
            { name: "model_name", type: "string", comment: "Human-readable model name" },
            { name: "input_price_per_1k_tokens", type: "string", comment: "Cost per 1K input tokens in USD" },
            { name: "output_price_per_1k_tokens", type: "string", comment: "Cost per 1K output tokens in USD" },
            { name: "effective_date", type: "string", comment: "Date when pricing became effective" },
          ],
        },
      },
    });

    pricingTable.addDependency(this.glueDatabase);

    // ─── Glue Crawler IAM Role ────────────────────────────────────────────────
    const crawlerRole = new iam.Role(this, "GlueCrawlerRole", {
      assumedBy: new iam.ServicePrincipal("glue.amazonaws.com"),
      description: "IAM role for Glue Crawler to crawl judged-scenarios in S3",
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName(
          "service-role/AWSGlueServiceRole"
        ),
      ],
    });

    // Grant S3 read access scoped to judged-scenarios paths
    crawlerRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["s3:GetObject", "s3:ListBucket"],
        resources: [
          evalBucket.bucketArn,
          `${evalBucket.bucketArn}/projects/*/judged-scenarios/*`,
        ],
      })
    );

    // ─── Glue Crawler ─────────────────────────────────────────────────────────
    this.glueCrawler = new glue.CfnCrawler(this, "JudgedScenariosCrawler", {
      name: "crucible-judged-scenarios-crawler",
      role: crawlerRole.roleArn,
      databaseName: "crucible_eval",
      description:
        "Crawls projects/*/judged-scenarios/ to update the Glue Data Catalog",
      targets: {
        s3Targets: [
          {
            path: `s3://${evalBucket.bucketName}/projects/`,
            exclusions: [
              "projects/*/policies/**",
              "projects/*/scenario-batches/**",
              "projects/*/jobs/**",
              "projects/**/project.json",
              "projects/**/.keep",
            ],
          },
        ],
      },
      schemaChangePolicy: {
        updateBehavior: "UPDATE_IN_DATABASE",
        deleteBehavior: "LOG",
      },
      recrawlPolicy: {
        recrawlBehavior: "CRAWL_NEW_FOLDERS_ONLY",
      },
      schedule: {
        // Run daily at 2 AM UTC — users can trigger manually for immediate updates
        scheduleExpression: "cron(0 2 * * ? *)",
      },
      configuration: JSON.stringify({
        Version: 1.0,
        Grouping: {
          TableGroupingPolicy: "CombineCompatibleSchemas",
        },
      }),
    });

    this.glueCrawler.addDependency(this.glueDatabase);

    // ─── Athena Workgroup ─────────────────────────────────────────────────────
    this.athenaWorkgroup = new athena.CfnWorkGroup(this, "EvalWorkgroup", {
      name: "crucible-eval",
      description: "Athena workgroup for Crucible evaluation analytics",
      state: "ENABLED",
      workGroupConfiguration: {
        resultConfiguration: {
          outputLocation: `s3://${this.athenaResultsBucket.bucketName}/query-results/`,
        },
        enforceWorkGroupConfiguration: true,
        publishCloudWatchMetricsEnabled: true,
        bytesScannedCutoffPerQuery: 10737418240, // 10 GB scan limit
      },
    });

    // ─── Athena Named Queries ─────────────────────────────────────────────────
    const queriesDir = path.join(__dirname, "..", "athena-queries");

    const binaryCorrectnessQuery = new athena.CfnNamedQuery(
      this,
      "BinaryCorrectnessQuery",
      {
        database: "crucible_eval",
        workGroup: "crucible-eval",
        name: "binary-correctness",
        description:
          "Computes per-model accuracy by comparing predicted labels against ground truth",
        queryString: fs.readFileSync(
          path.join(queriesDir, "binary-correctness.sql"),
          "utf-8"
        ),
      }
    );
    binaryCorrectnessQuery.addDependency(this.athenaWorkgroup);

    const confusionMatrixQuery = new athena.CfnNamedQuery(
      this,
      "ConfusionMatrixQuery",
      {
        database: "crucible_eval",
        workGroup: "crucible-eval",
        name: "confusion-matrix",
        description:
          "Computes confusion matrix (TP/TN/FP/FN) and error rates per model",
        queryString: fs.readFileSync(
          path.join(queriesDir, "confusion-matrix.sql"),
          "utf-8"
        ),
      }
    );
    confusionMatrixQuery.addDependency(this.athenaWorkgroup);

    const costPerInvocationQuery = new athena.CfnNamedQuery(
      this,
      "CostPerInvocationQuery",
      {
        database: "crucible_eval",
        workGroup: "crucible-eval",
        name: "cost-per-invocation",
        description:
          "Computes cost per invocation by joining token counts with Bedrock pricing",
        queryString: fs.readFileSync(
          path.join(queriesDir, "cost-per-invocation.sql"),
          "utf-8"
        ),
      }
    );
    costPerInvocationQuery.addDependency(this.athenaWorkgroup);

    const latencyAggregatesQuery = new athena.CfnNamedQuery(
      this,
      "LatencyAggregatesQuery",
      {
        database: "crucible_eval",
        workGroup: "crucible-eval",
        name: "latency-aggregates",
        description:
          "Computes latency metrics (mean, median, p95, p99) per model",
        queryString: fs.readFileSync(
          path.join(queriesDir, "latency-aggregates.sql"),
          "utf-8"
        ),
      }
    );
    latencyAggregatesQuery.addDependency(this.athenaWorkgroup);

    const modelRankingQuery = new athena.CfnNamedQuery(
      this,
      "ModelRankingQuery",
      {
        database: "crucible_eval",
        workGroup: "crucible-eval",
        name: "model-ranking",
        description:
          "Comprehensive model ranking with accuracy, F1, cost, and latency metrics",
        queryString: fs.readFileSync(
          path.join(queriesDir, "model-ranking.sql"),
          "utf-8"
        ),
      }
    );
    modelRankingQuery.addDependency(this.athenaWorkgroup);

    // ─── CDK Outputs ──────────────────────────────────────────────────────────
    new cdk.CfnOutput(this, "GlueDatabaseName", {
      value: "crucible_eval",
      description: "Glue Data Catalog database name",
      exportName: "Crucible-GlueDatabaseName",
    });

    new cdk.CfnOutput(this, "GlueTableName", {
      value: "judged_scenarios",
      description: "Glue Data Catalog table name for judged scenarios",
      exportName: "Crucible-GlueTableName",
    });

    new cdk.CfnOutput(this, "PricingTableName", {
      value: "bedrock_pricing",
      description: "Glue Data Catalog table name for pricing reference",
      exportName: "Crucible-PricingTableName",
    });

    new cdk.CfnOutput(this, "GlueCrawlerName", {
      value: this.glueCrawler.name!,
      description: "Glue Crawler name",
      exportName: "Crucible-GlueCrawlerName",
    });

    new cdk.CfnOutput(this, "AthenaWorkgroupName", {
      value: this.athenaWorkgroup.name,
      description: "Athena Workgroup name",
      exportName: "Crucible-AthenaWorkgroupName",
    });

    new cdk.CfnOutput(this, "AthenaResultsBucketName", {
      value: this.athenaResultsBucket.bucketName,
      description: "S3 bucket for Athena query results",
      exportName: "Crucible-AthenaResultsBucketName",
    });
  }
}
