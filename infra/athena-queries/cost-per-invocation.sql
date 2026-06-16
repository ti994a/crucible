-- Cost Per Invocation Query
-- Computes cost per model invocation by joining token counts with pricing table.
-- Cost formula: (input_tokens * input_price / 1000) + (output_tokens * output_price / 1000)
-- Validates: Requirements 8.4, 8.9

SELECT
  js."llm-judge" AS model_id,
  js."llm-judge-temp" AS temperature,
  js.project_slug,
  COUNT(*) AS total_invocations,
  SUM(js."llm-judge-input-tokens") AS total_input_tokens,
  SUM(js."llm-judge-output-tokens") AS total_output_tokens,
  SUM(
    (CAST(js."llm-judge-input-tokens" AS DOUBLE) * CAST(bp.input_price_per_1k_tokens AS DOUBLE) / 1000.0)
    + (CAST(js."llm-judge-output-tokens" AS DOUBLE) * CAST(bp.output_price_per_1k_tokens AS DOUBLE) / 1000.0)
  ) AS total_cost_usd,
  AVG(
    (CAST(js."llm-judge-input-tokens" AS DOUBLE) * CAST(bp.input_price_per_1k_tokens AS DOUBLE) / 1000.0)
    + (CAST(js."llm-judge-output-tokens" AS DOUBLE) * CAST(bp.output_price_per_1k_tokens AS DOUBLE) / 1000.0)
  ) AS avg_cost_per_invocation_usd,
  -- Accuracy for cost vs. accuracy scatter plot
  CAST(SUM(CASE WHEN js."is-compliant" = js."judged-compliant" THEN 1 ELSE 0 END) AS DOUBLE)
    / COUNT(*) AS accuracy
FROM crucible_eval.judged_scenarios js
LEFT JOIN crucible_eval.bedrock_pricing bp
  ON js."llm-judge" = bp.model_id
WHERE js."judged-status" = 'success'
GROUP BY js."llm-judge", js."llm-judge-temp", js.project_slug
ORDER BY total_cost_usd ASC;
