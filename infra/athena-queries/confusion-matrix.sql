-- Confusion Matrix Query
-- Computes TP, TN, FP, FN counts per model.
-- TP: is-compliant = true AND judged-compliant = true (both agree compliant)
-- TN: is-compliant = false AND judged-compliant = false (both agree non-compliant)
-- FP: is-compliant = false AND judged-compliant = true (predicted compliant, actually non-compliant)
-- FN: is-compliant = true AND judged-compliant = false (predicted non-compliant, actually compliant)
-- Note: In compliance domain, "positive" = compliant.
-- Validates: Requirements 8.3, 8.6

SELECT
  "llm-judge" AS model_id,
  "llm-judge-temp" AS temperature,
  project_slug,
  SUM(CASE WHEN "is-compliant" = true AND "judged-compliant" = true THEN 1 ELSE 0 END) AS true_positives,
  SUM(CASE WHEN "is-compliant" = false AND "judged-compliant" = false THEN 1 ELSE 0 END) AS true_negatives,
  SUM(CASE WHEN "is-compliant" = false AND "judged-compliant" = true THEN 1 ELSE 0 END) AS false_positives,
  SUM(CASE WHEN "is-compliant" = true AND "judged-compliant" = false THEN 1 ELSE 0 END) AS false_negatives,
  -- Derived rates
  CAST(SUM(CASE WHEN "is-compliant" = false AND "judged-compliant" = true THEN 1 ELSE 0 END) AS DOUBLE)
    / NULLIF(SUM(CASE WHEN "is-compliant" = false THEN 1 ELSE 0 END), 0) AS false_positive_rate,
  CAST(SUM(CASE WHEN "is-compliant" = true AND "judged-compliant" = false THEN 1 ELSE 0 END) AS DOUBLE)
    / NULLIF(SUM(CASE WHEN "is-compliant" = true THEN 1 ELSE 0 END), 0) AS false_negative_rate,
  COUNT(*) AS total_evaluated
FROM crucible_eval.judged_scenarios
WHERE "judged-status" = 'success'
GROUP BY "llm-judge", "llm-judge-temp", project_slug
ORDER BY model_id, temperature;
