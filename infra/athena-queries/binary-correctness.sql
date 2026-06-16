-- Binary Correctness Query
-- Computes per-scenario correctness: a judgment is correct when
-- the predicted label (judged-compliant) matches the ground truth (is-compliant).
-- Only includes scenarios with judged-status = 'success'.
-- Validates: Requirements 8.3, 8.4, 8.6

SELECT
  "llm-judge" AS model_id,
  "llm-judge-temp" AS temperature,
  project_slug,
  COUNT(*) AS total_judged,
  SUM(CASE WHEN "is-compliant" = "judged-compliant" THEN 1 ELSE 0 END) AS correct_count,
  CAST(SUM(CASE WHEN "is-compliant" = "judged-compliant" THEN 1 ELSE 0 END) AS DOUBLE)
    / COUNT(*) AS accuracy
FROM crucible_eval.judged_scenarios
WHERE "judged-status" = 'success'
GROUP BY "llm-judge", "llm-judge-temp", project_slug
ORDER BY accuracy DESC;
