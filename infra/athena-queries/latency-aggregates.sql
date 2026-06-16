-- Latency Aggregates Query
-- Computes mean, median (approx_percentile 0.5), p95, and p99 latency per model.
-- Validates: Requirements 8.7, 8.10

SELECT
  "llm-judge" AS model_id,
  "llm-judge-temp" AS temperature,
  project_slug,
  COUNT(*) AS total_invocations,
  AVG(CAST("llm-judge-latency-ms" AS DOUBLE)) AS mean_latency_ms,
  approx_percentile(CAST("llm-judge-latency-ms" AS DOUBLE), 0.5) AS median_latency_ms,
  approx_percentile(CAST("llm-judge-latency-ms" AS DOUBLE), 0.95) AS p95_latency_ms,
  approx_percentile(CAST("llm-judge-latency-ms" AS DOUBLE), 0.99) AS p99_latency_ms,
  MIN("llm-judge-latency-ms") AS min_latency_ms,
  MAX("llm-judge-latency-ms") AS max_latency_ms
FROM crucible_eval.judged_scenarios
WHERE "judged-status" = 'success'
GROUP BY "llm-judge", "llm-judge-temp", project_slug
ORDER BY model_id, temperature;
