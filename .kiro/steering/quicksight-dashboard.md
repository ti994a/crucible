---
inclusion: fileMatch
fileMatchPattern: "**/*quicksight*,**/*dashboard*,**/*analytics*,**/*visual*,**/*report*"
description: "QuickSight dashboard implementation: Glue/Athena pipeline, visualizations, computed metrics"
---

# QuickSight Dashboard Standards

## Data Source

QuickSight connects directly to the S3 bucket containing Judged_Scenario_Files. Use a QuickSight S3 data source with a manifest file pointing to the `judged-scenarios/` prefix.

### S3 Manifest Approach

QuickSight reads JSON files from S3 via a manifest. The manifest can use a prefix pattern:

```json
{
  "fileLocations": [
    {
      "URIPrefixes": [
        "s3://<bucket>/projects/"
      ]
    }
  ],
  "globalUploadSettings": {
    "format": "JSON"
  }
}
```

Alternatively, use Amazon Athena as an intermediate — create a Glue table over the S3 data and query via Athena from QuickSight. This gives more flexible querying.

## Recommended Architecture: S3 → Athena → QuickSight

1. **AWS Glue Crawler** — crawls `judged-scenarios/` to infer schema
2. **Athena table** — queryable view of all judged scenarios across projects
3. **QuickSight dataset** — connects to Athena, partitioned by project slug

This gives you SQL-level filtering (WHERE project = X) and aggregation before visualization.

## Dashboard Visualizations

### 1. Confusion Matrix (per model)
- Type: Pivot table or heat map
- Rows: Actual (is-compliant true/false)
- Columns: Predicted (judged-compliant true/false)
- Values: Count
- Filter: Model selector, Project selector

### 2. Cost vs. Accuracy Scatter Plot
- Type: Scatter plot
- X-axis: Total estimated cost (sum of tokens × price)
- Y-axis: Accuracy percentage
- Data points: One per (model + params) combination
- Color: Model family
- Size: Number of scenarios evaluated

### 3. Accuracy by Complexity Level
- Type: Grouped bar chart or line chart
- X-axis: Complexity_Stratum (from batch metadata)
- Y-axis: Accuracy percentage
- Series: One line/bar group per model
- Shows degradation as complexity increases

### 4. False Positive / False Negative Rate Breakdown
- Type: Stacked bar chart or dual-axis bar chart
- X-axis: Model
- Y-axis: Rate (percentage)
- Bars: FP rate and FN rate side by side
- Helps identify model bias (over-flagging vs under-flagging)

### 5. Model Ranking Table
- Type: Table visualization with conditional formatting
- Columns: Model, Accuracy, F1, FP Rate, FN Rate, Avg Latency, Est. Cost
- Sortable by any column
- Color gradient on accuracy (green = high, red = low)

### 6. Cost-to-Achieve-X%-Accuracy Analysis
- Type: Line chart or decision table
- X-axis: Accuracy target (90%, 92%, 94%, ..., 99%)
- Y-axis: Estimated cost
- Series: One per model
- Shows which models are cost-effective at each quality threshold

## Computed Fields

These fields are derived from the raw Judged_Scenario_Schema fields:

```sql
-- Correctness
CASE WHEN "judged-compliant" = "is-compliant" THEN 1 ELSE 0 END AS correct

-- True Positive (correctly identified non-compliant)
CASE WHEN "is-compliant" = false AND "judged-compliant" = false THEN 1 ELSE 0 END AS true_positive

-- True Negative (correctly identified compliant)
CASE WHEN "is-compliant" = true AND "judged-compliant" = true THEN 1 ELSE 0 END AS true_negative

-- False Positive (incorrectly flagged as non-compliant)
CASE WHEN "is-compliant" = true AND "judged-compliant" = false THEN 1 ELSE 0 END AS false_positive

-- False Negative (missed non-compliant)
CASE WHEN "is-compliant" = false AND "judged-compliant" = true THEN 1 ELSE 0 END AS false_negative

-- Estimated cost (requires pricing lookup)
("llm-judge-input-tokens" * input_price_per_token) + ("llm-judge-output-tokens" * output_price_per_token) AS estimated_cost
```

## Project Selector

- Use a QuickSight **Parameter** bound to a **Control** (dropdown)
- Populate from distinct project slugs in the dataset
- All visuals filter on the selected project parameter
- Dashboard refreshes all visuals when project selection changes

## Data Refresh

- Use QuickSight SPICE dataset with scheduled refresh (e.g., hourly)
- Or use direct query mode against Athena for real-time data (slightly slower but always current)
- New Judged_Scenario_Files in S3 are picked up on next refresh cycle

## Pricing Data

Store Bedrock model pricing in a reference table (CSV in S3 or a small Athena table):

```csv
model_id,input_price_per_1k_tokens,output_price_per_1k_tokens
us.anthropic.claude-sonnet-4-20250514-v1:0,0.003,0.015
us.amazon.nova-pro-v1:0,0.0008,0.0032
```

Join this with judged scenario data to compute costs.

## Deployment

- QuickSight dashboards can be defined via CDK using `aws-cdk-lib/aws-quicksight`
- Or configure manually through the QuickSight console for initial setup
- Share dashboard via QuickSight embedding or direct console access
