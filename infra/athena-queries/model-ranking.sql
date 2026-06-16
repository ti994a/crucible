-- Model Ranking Query
-- Comprehensive model comparison with accuracy, F1 score, cost, and latency.
-- Validates: Requirements 8.4, 8.5, 8.7, 8.9, 8.10

WITH metrics AS (
  SELECT
    js."llm-judge" AS model_id,
    js."llm-judge-temp" AS temperature,
    js.project_slug,
    COUNT(*) AS total_judged,
    -- Confusion matrix cells
    SUM(CASE WHEN js."is-compliant" = true AND js."judged-compliant" = true THEN 1 ELSE 0 END) AS tp,
    SUM(CASE WHEN js."is-compliant" = false AND js."judged-compliant" = false THEN 1 ELSE 0 END) AS tn,
    SUM(CASE WHEN js."is-compliant" = false AND js."judged-compliant" = true THEN 1 ELSE 0 END) AS fp,
    SUM(CASE WHEN js."is-compliant" = true AND js."judged-compliant" = false THEN 1 ELSE 0 END) AS fn,
    -- Cost
    SUM(
      (CAST(js."llm-judge-input-tokens" AS DOUBLE) * CAST(bp.input_price_per_1k_tokens AS DOUBLE) / 1000.0)
      + (CAST(js."llm-judge-output-tokens" AS DOUBLE) * CAST(bp.output_price_per_1k_tokens AS DOUBLE) / 1000.0)
    ) AS total_cost_usd,
    -- Latency
    AVG(CAST(js."llm-judge-latency-ms" AS DOUBLE)) AS mean_latency_ms,
    approx_percentile(CAST(js."llm-judge-latency-ms" AS DOUBLE), 0.5) AS median_latency_ms,
    approx_percentile(CAST(js."llm-judge-latency-ms" AS DOUBLE), 0.95) AS p95_latency_ms,
    approx_percentile(CAST(js."llm-judge-latency-ms" AS DOUBLE), 0.99) AS p99_latency_ms
  FROM crucible_eval.judged_scenarios js
  LEFT JOIN crucible_eval.bedrock_pricing bp
    ON js."llm-judge" = bp.model_id
  WHERE js."judged-status" = 'success'
  GROUP BY js."llm-judge", js."llm-judge-temp", js.project_slug
)
SELECT
  model_id,
  temperature,
  project_slug,
  total_judged,
  tp, tn, fp, fn,
  -- Accuracy
  CAST((tp + tn) AS DOUBLE) / total_judged AS accuracy,
  -- Precision: TP / (TP + FP)
  CAST(tp AS DOUBLE) / NULLIF(tp + fp, 0) AS precision,
  -- Recall: TP / (TP + FN)
  CAST(tp AS DOUBLE) / NULLIF(tp + fn, 0) AS recall,
  -- F1 Score: 2 * (precision * recall) / (precision + recall)
  2.0 * (CAST(tp AS DOUBLE) / NULLIF(tp + fp, 0)) * (CAST(tp AS DOUBLE) / NULLIF(tp + fn, 0))
    / NULLIF((CAST(tp AS DOUBLE) / NULLIF(tp + fp, 0)) + (CAST(tp AS DOUBLE) / NULLIF(tp + fn, 0)), 0) AS f1_score,
  -- Cost
  total_cost_usd,
  total_cost_usd / total_judged AS avg_cost_per_invocation_usd,
  -- Latency
  mean_latency_ms,
  median_latency_ms,
  p95_latency_ms,
  p99_latency_ms
FROM metrics
ORDER BY accuracy DESC, f1_score DESC;
