# QuickSight Dashboard Visualization Definitions

This document specifies the visualization configurations for the Crucible Eval Dashboard.
These visualizations are defined using the QuickSight `Definition` property in the CDK stack
(`infra/lib/quicksight-stack.ts`) and reference the joined dataset with calculated fields.

## Dataset Fields Reference

### Source Fields (from judged_scenarios table)
| Field | Type | Description |
|-------|------|-------------|
| `scenario-id` | STRING | Unique scenario identifier |
| `scenario-detail` | STRING | Scenario narrative text |
| `is-compliant` | BOOLEAN | Ground truth compliance label |
| `non-compliant-reason` | STRING | Ground truth violation explanation |
| `judged-status` | STRING | "success" or "failed" |
| `judged-compliant` | BOOLEAN | Model's predicted compliance label |
| `judged-compliant-reason` | STRING | Model's reasoning |
| `llm-judge-input-tokens` | INTEGER | Input token count |
| `llm-judge-output-tokens` | INTEGER | Output token count |
| `llm-judge-total-tokens` | INTEGER | Total token count |
| `llm-judge-latency-ms` | INTEGER | Response latency in milliseconds |
| `judged-dtm` | STRING | ISO 8601 judgment timestamp |
| `llm-judge` | STRING | Model identifier used |
| `llm-judge-temp` | DECIMAL | Temperature parameter |
| `llm-judge-params` | STRING | Serialized non-default params |
| `project_slug` | STRING | Project identifier |

### Source Fields (from bedrock_pricing table)
| Field | Type | Description |
|-------|------|-------------|
| `model_id` | STRING | Bedrock model identifier |
| `model_name` | STRING | Human-readable model name |
| `input_price_per_1k_tokens` | STRING | Input token price per 1K |
| `output_price_per_1k_tokens` | STRING | Output token price per 1K |

### Calculated Fields (defined in dataset)
| Field | Expression | Description |
|-------|-----------|-------------|
| `is_correct` | `ifelse({is-compliant} = {judged-compliant}, 1, 0)` | Binary correctness indicator |
| `cost_per_invocation` | `(input_tokens × input_price / 1000) + (output_tokens × output_price / 1000)` | Per-invocation cost in USD |
| `true_positive` | `ifelse(is-compliant=true AND judged-compliant=true, 1, 0)` | TP indicator |
| `true_negative` | `ifelse(is-compliant=false AND judged-compliant=false, 1, 0)` | TN indicator |
| `false_positive` | `ifelse(is-compliant=false AND judged-compliant=true, 1, 0)` | FP indicator |
| `false_negative` | `ifelse(is-compliant=true AND judged-compliant=false, 1, 0)` | FN indicator |

## Dashboard Parameters

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `project_slug` | String | "ALL" | Project filter — dropdown bound to distinct project_slug values |

## Dashboard Layout

The dashboard uses a single sheet with a grid layout. Visualizations are arranged in a
logical flow: summary metrics at top, detailed breakdowns below.

---

## Visual 1: Confusion Matrix (Heat Map / Pivot Table)

**Requirement:** 8.3

**Type:** Pivot Table (Heat Map)

**Purpose:** Display TP/TN/FP/FN counts per Judgment LLM as a color-coded matrix.

**Configuration:**
- **Rows:** `llm-judge` (model identifier)
- **Columns:** Classification category (TP, TN, FP, FN)
- **Values:** SUM of each confusion matrix cell
- **Conditional Formatting:** Color scale from green (high TP/TN) to red (high FP/FN)

**QuickSight Visual Type:** `PIVOT_TABLE` or `HEAT_MAP`

**Aggregation:**
```sql
SELECT
  "llm-judge" AS model,
  SUM(true_positive) AS TP,
  SUM(true_negative) AS TN,
  SUM(false_positive) AS FP,
  SUM(false_negative) AS FN
FROM joined_dataset
WHERE project_slug = <<$project_slug>>
GROUP BY "llm-judge"
```

**Formatting:**
- Cell background color gradient: white → dark green for correct (TP, TN), white → dark red for errors (FP, FN)
- Bold font for totals row
- Column headers: "True Positive", "True Negative", "False Positive", "False Negative"

---

## Visual 2: Cost vs. Accuracy (Scatter Plot)

**Requirement:** 8.4

**Type:** Scatter Plot

**Purpose:** One data point per model+params combo, X-axis = estimated cost, Y-axis = accuracy percentage.

**Configuration:**
- **X-Axis:** Average `cost_per_invocation` (aggregated per model+params combo)
- **Y-Axis:** Accuracy % = `SUM(is_correct) / COUNT(*) × 100`
- **Group/Color:** `llm-judge` (model identifier)
- **Size:** Total invocations count (bubble size proportional to sample size)
- **Tooltip:** Model name, temperature, accuracy %, avg cost, sample count

**QuickSight Visual Type:** `SCATTER_PLOT`

**Aggregation:**
```sql
SELECT
  "llm-judge" AS model,
  "llm-judge-temp" AS temperature,
  "llm-judge-params" AS params,
  AVG(cost_per_invocation) AS avg_cost,
  (CAST(SUM(is_correct) AS DOUBLE) / COUNT(*)) * 100 AS accuracy_pct,
  COUNT(*) AS sample_count
FROM joined_dataset
WHERE project_slug = <<$project_slug>>
GROUP BY "llm-judge", "llm-judge-temp", "llm-judge-params"
```

**Formatting:**
- X-axis label: "Average Cost per Invocation ($)"
- Y-axis label: "Accuracy (%)"
- Y-axis range: 0–100
- Reference line at Y=90% (dashed, labeled "90% threshold")
- Legend showing model color mapping
- Data labels showing model name abbreviation

---

## Visual 3: Accuracy by Complexity (Grouped Bar Chart)

**Requirement:** 8.5

**Type:** Grouped Bar Chart

**Purpose:** Show how each model performs as scenario complexity increases.

**Configuration:**
- **X-Axis (Category):** Complexity_Stratum (derived from batch configuration metadata)
- **Y-Axis (Value):** Accuracy % = `SUM(is_correct) / COUNT(*) × 100`
- **Group/Color:** `llm-judge` (model identifier)
- **Sort:** Complexity strata ordered by increasing difficulty

**QuickSight Visual Type:** `BAR_CHART` (Grouped/Clustered)

**Aggregation:**
```sql
SELECT
  complexity_stratum,
  "llm-judge" AS model,
  (CAST(SUM(is_correct) AS DOUBLE) / COUNT(*)) * 100 AS accuracy_pct
FROM joined_dataset
WHERE project_slug = <<$project_slug>>
GROUP BY complexity_stratum, "llm-judge"
ORDER BY complexity_stratum
```

**Formatting:**
- Y-axis label: "Accuracy (%)"
- Y-axis range: 0–100
- X-axis label: "Complexity Stratum"
- Legend showing model color mapping
- Bar labels showing percentage value
- Reference line at Y=90% (horizontal dashed line)

**Note:** Complexity_Stratum is derived from the batch configuration (policies per scenario + scenario length). If not directly available as a column, it can be computed as a calculated field from the batch metadata or inferred from the filename convention.

---

## Visual 4: FP/FN Rate Breakdown (Stacked Bar Chart)

**Requirement:** 8.6

**Type:** Stacked Bar Chart

**Purpose:** Show false positive and false negative rates per model to identify bias patterns.

**Configuration:**
- **X-Axis (Category):** `llm-judge` (model identifier)
- **Y-Axis (Value):** Rate percentage
- **Stack segments:** FP Rate (%), FN Rate (%)
- **Colors:** Orange for FP Rate, Red for FN Rate

**QuickSight Visual Type:** `BAR_CHART` (Stacked)

**Aggregation:**
```sql
SELECT
  "llm-judge" AS model,
  (CAST(SUM(false_positive) AS DOUBLE) / NULLIF(SUM(false_positive) + SUM(true_negative), 0)) * 100 AS fp_rate_pct,
  (CAST(SUM(false_negative) AS DOUBLE) / NULLIF(SUM(false_negative) + SUM(true_positive), 0)) * 100 AS fn_rate_pct
FROM joined_dataset
WHERE project_slug = <<$project_slug>>
GROUP BY "llm-judge"
```

**Formatting:**
- Y-axis label: "Error Rate (%)"
- Y-axis range: 0–100
- X-axis label: "Model"
- Stack colors: Orange (#FF8C00) for False Positive Rate, Red (#DC143C) for False Negative Rate
- Legend: "False Positive Rate", "False Negative Rate"
- Data labels showing percentage values on each segment

---

## Visual 5: Model Ranking Table

**Requirement:** 8.7

**Type:** Table (sortable)

**Purpose:** Sortable leaderboard of all models ranked by accuracy, F1, cost, or latency.

**Configuration:**
- **Columns:**
  - Model Name (`model_name` from pricing join, fallback to `llm-judge`)
  - Temperature (`llm-judge-temp`)
  - Accuracy % (`SUM(is_correct) / COUNT(*) × 100`)
  - F1 Score (computed)
  - Precision (TP / (TP + FP))
  - Recall (TP / (TP + FN))
  - Avg Cost per Invocation (`AVG(cost_per_invocation)`)
  - Avg Latency ms (`AVG(llm-judge-latency-ms)`)
  - p95 Latency ms
  - Total Invocations (`COUNT(*)`)
- **Sort:** User-selectable, default sort by Accuracy % descending
- **Conditional Formatting:**
  - Accuracy: Green ≥ 95%, Yellow 85–95%, Red < 85%
  - F1 Score: Green ≥ 0.9, Yellow 0.7–0.9, Red < 0.7
  - Cost: Green (lowest 25%), Yellow (middle 50%), Red (highest 25%)
  - Latency: Green ≤ 2000ms, Yellow 2000–5000ms, Red > 5000ms

**QuickSight Visual Type:** `TABLE`

**Aggregation:**
```sql
SELECT
  COALESCE(model_name, "llm-judge") AS model_display_name,
  "llm-judge-temp" AS temperature,
  (CAST(SUM(is_correct) AS DOUBLE) / COUNT(*)) * 100 AS accuracy_pct,
  -- F1 = 2 * (precision * recall) / (precision + recall)
  2.0 * (
    (CAST(SUM(true_positive) AS DOUBLE) / NULLIF(SUM(true_positive) + SUM(false_positive), 0)) *
    (CAST(SUM(true_positive) AS DOUBLE) / NULLIF(SUM(true_positive) + SUM(false_negative), 0))
  ) / NULLIF(
    (CAST(SUM(true_positive) AS DOUBLE) / NULLIF(SUM(true_positive) + SUM(false_positive), 0)) +
    (CAST(SUM(true_positive) AS DOUBLE) / NULLIF(SUM(true_positive) + SUM(false_negative), 0)),
    0
  ) AS f1_score,
  (CAST(SUM(true_positive) AS DOUBLE) / NULLIF(SUM(true_positive) + SUM(false_positive), 0)) AS precision_val,
  (CAST(SUM(true_positive) AS DOUBLE) / NULLIF(SUM(true_positive) + SUM(false_negative), 0)) AS recall_val,
  AVG(cost_per_invocation) AS avg_cost,
  AVG("llm-judge-latency-ms") AS avg_latency_ms,
  APPROX_PERCENTILE("llm-judge-latency-ms", 0.95) AS p95_latency_ms,
  COUNT(*) AS total_invocations
FROM joined_dataset
WHERE project_slug = <<$project_slug>>
GROUP BY COALESCE(model_name, "llm-judge"), "llm-judge-temp"
ORDER BY accuracy_pct DESC
```

**Formatting:**
- Header row: Bold, dark background
- Alternating row colors for readability
- Number formatting: Accuracy/F1 to 2 decimal places, Cost to 6 decimal places, Latency as integers
- Conditional formatting applied per cell based on thresholds above
- Sortable columns with sort indicators

---

## Visual 6: Cost-to-Achieve Threshold (Line Chart)

**Requirement:** 8.8

**Type:** Line Chart (Multi-series)

**Purpose:** For each model, show the estimated cost to reach 90%, 95%, 99% accuracy targets.

**Configuration:**
- **X-Axis:** Accuracy threshold (90%, 95%, 99%)
- **Y-Axis:** Estimated total cost to achieve threshold
- **Lines:** One line per model
- **Calculation Method:** Based on current accuracy and cost-per-invocation, extrapolate the number of additional invocations needed (assuming linear improvement with additional data, or fixed cost scaling)

**QuickSight Visual Type:** `LINE_CHART`

**Calculation Logic:**
For each model with current accuracy `A` and average cost per invocation `C`:
- If A ≥ target: cost = current total cost (already achieved)
- If A < target: estimated additional scenarios = current_count × (target - A) / (A - baseline)
  - Simplified: estimated_cost_at_threshold = (target / A) × total_cost_so_far
  - This assumes linear cost scaling; in practice, higher accuracy targets require exponentially more data

**Aggregation (per threshold):**
```sql
-- For each model, compute current metrics
WITH model_metrics AS (
  SELECT
    "llm-judge" AS model,
    (CAST(SUM(is_correct) AS DOUBLE) / COUNT(*)) AS accuracy,
    SUM(cost_per_invocation) AS total_cost,
    AVG(cost_per_invocation) AS avg_cost,
    COUNT(*) AS n
  FROM joined_dataset
  WHERE project_slug = <<$project_slug>>
  GROUP BY "llm-judge"
)
-- Then compute estimated cost at each threshold
SELECT
  model,
  accuracy * 100 AS current_accuracy_pct,
  -- Cost to reach 90%
  CASE WHEN accuracy >= 0.90 THEN total_cost
       ELSE avg_cost * n * (0.90 / accuracy)
  END AS cost_to_90,
  -- Cost to reach 95%
  CASE WHEN accuracy >= 0.95 THEN total_cost
       ELSE avg_cost * n * (0.95 / accuracy)
  END AS cost_to_95,
  -- Cost to reach 99%
  CASE WHEN accuracy >= 0.99 THEN total_cost
       ELSE avg_cost * n * (0.99 / accuracy)
  END AS cost_to_99
FROM model_metrics
```

**Formatting:**
- X-axis label: "Accuracy Threshold (%)"
- Y-axis label: "Estimated Cost ($)"
- Y-axis: logarithmic scale (costs can vary by orders of magnitude)
- Line style: Solid with markers at each threshold point
- Legend showing model name for each line
- Marker labels showing dollar amount
- Color-coded lines matching scatter plot color scheme

---

## Visual 7: Latency Distribution (Box Plot)

**Requirement:** 8.10

**Type:** Box Plot (Box-and-Whisker)

**Purpose:** Show latency distribution per model with mean, median, p95, and p99 statistics.

**Configuration:**
- **X-Axis (Category):** `llm-judge` (model identifier)
- **Y-Axis (Value):** `llm-judge-latency-ms`
- **Box Statistics:**
  - Minimum: MIN(latency)
  - Q1: APPROX_PERCENTILE(latency, 0.25)
  - Median: APPROX_PERCENTILE(latency, 0.50)
  - Q3: APPROX_PERCENTILE(latency, 0.75)
  - Maximum: MAX(latency) (or p99 for outlier trimming)
  - Mean: AVG(latency) — shown as marker inside box
- **Whiskers:** Extend to p5 and p95
- **Outliers:** Individual points beyond p95/p5

**QuickSight Visual Type:** `BOX_PLOT`

**Aggregation:**
```sql
SELECT
  "llm-judge" AS model,
  MIN("llm-judge-latency-ms") AS min_latency,
  APPROX_PERCENTILE("llm-judge-latency-ms", 0.25) AS p25_latency,
  APPROX_PERCENTILE("llm-judge-latency-ms", 0.50) AS median_latency,
  APPROX_PERCENTILE("llm-judge-latency-ms", 0.75) AS p75_latency,
  APPROX_PERCENTILE("llm-judge-latency-ms", 0.95) AS p95_latency,
  APPROX_PERCENTILE("llm-judge-latency-ms", 0.99) AS p99_latency,
  MAX("llm-judge-latency-ms") AS max_latency,
  AVG("llm-judge-latency-ms") AS mean_latency
FROM joined_dataset
WHERE project_slug = <<$project_slug>>
GROUP BY "llm-judge"
```

**Formatting:**
- Y-axis label: "Latency (ms)"
- X-axis label: "Model"
- Box fill: Light blue with darker border
- Mean marker: Diamond symbol inside box
- Median line: Bold horizontal line
- Whisker style: Capped lines extending to p5/p95
- Reference lines: Horizontal lines at 2000ms and 5000ms (performance thresholds)
- Tooltip: Show all statistics (min, p25, median, mean, p75, p95, p99, max)

---

## Setup Guide

### Deploying the Dashboard

The CDK stack deploys the QuickSight DataSource, DataSet, and Dashboard shell. The full
visual configurations are applied via the QuickSight `Definition` property in the CDK
template, which defines sheets and visual placeholders.

**Post-deployment steps:**

1. **Run Glue Crawler** — Ensure the Glue Crawler has run at least once to populate the
   Athena table with judged scenario data.

2. **Trigger SPICE Ingestion** — After the crawler completes, trigger a SPICE ingestion
   on the QuickSight dataset to load data:
   ```bash
   aws quicksight create-ingestion \
     --aws-account-id <ACCOUNT_ID> \
     --data-set-id crucible-eval-dataset \
     --ingestion-id "initial-$(date +%s)"
   ```

3. **Verify Dashboard** — Open the QuickSight console and navigate to the
   "Crucible Eval Dashboard" to verify all visuals render correctly.

4. **Configure Refresh Schedule** — Set up a SPICE refresh schedule to keep data current:
   ```bash
   aws quicksight create-refresh-schedule \
     --aws-account-id <ACCOUNT_ID> \
     --data-set-id crucible-eval-dataset \
     --schedule '{
       "ScheduleId": "daily-refresh",
       "ScheduleFrequency": {"Interval": "DAILY", "TimeOfTheDay": "06:00"},
       "RefreshType": "FULL_REFRESH"
     }'
   ```

### Customizing Visualizations

To modify visualizations after deployment:

1. **Console Method** (Recommended for iterating on visuals):
   - Open QuickSight console → Dashboards → Crucible Eval Dashboard
   - Click "Edit" to enter analysis mode
   - Modify visuals using the drag-and-drop interface
   - Publish changes when satisfied

2. **API Method** (For programmatic updates):
   - Export current definition: `aws quicksight describe-dashboard-definition`
   - Modify the JSON definition
   - Update via: `aws quicksight update-dashboard`

3. **CDK Method** (For infrastructure-as-code changes):
   - Update the `Definition` property in `quicksight-stack.ts`
   - Run `cdk deploy QuickSightStack`

### Adding New Visualizations

When adding new visuals to the dashboard:
1. Define the visual specification in this document
2. Add the corresponding sheet/visual definition in the CDK stack
3. Ensure any new calculated fields are defined in the dataset
4. Test with sample data before deploying to production
