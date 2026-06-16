# Bedrock Pricing Reference — Update Process

## Overview

The file `bedrock-pricing.csv` contains Amazon Bedrock model pricing used by the Athena/QuickSight analytics pipeline to compute per-invocation and aggregate costs from judged scenario token usage.

## When to Update

Update this file whenever:
- Amazon Bedrock announces pricing changes for existing models
- New models are added to the platform's evaluation workflow
- Models are deprecated or removed from Bedrock availability

## CSV Format

```csv
model_id,model_name,input_price_per_1k_tokens,output_price_per_1k_tokens,effective_date
```

| Column | Description |
|--------|-------------|
| `model_id` | Bedrock model identifier (e.g., `anthropic.claude-3-sonnet-20240229-v1:0`) |
| `model_name` | Human-readable display name |
| `input_price_per_1k_tokens` | Cost in USD per 1,000 input tokens |
| `output_price_per_1k_tokens` | Cost in USD per 1,000 output tokens |
| `effective_date` | ISO date when this pricing became effective (YYYY-MM-DD) |

## Update Steps

1. Check the latest pricing at [Amazon Bedrock Pricing](https://aws.amazon.com/bedrock/pricing/)
2. Edit `infra/data/bedrock-pricing.csv` with updated or new rows
3. Deploy the CDK analytics stack to sync the CSV to S3:
   ```bash
   cd infra
   npx cdk deploy CrucibleAnalyticsStack
   ```
4. Run the Glue Crawler (or wait for the next scheduled run at 2 AM UTC):
   ```bash
   aws glue start-crawler --name crucible-judged-scenarios-crawler
   ```
5. In QuickSight, refresh the dataset to pick up pricing changes

## Cost Formula

The QuickSight dashboard computes cost per invocation as:

```sql
(llm_judge_input_tokens * CAST(input_price_per_1k_tokens AS DOUBLE) / 1000.0)
+ (llm_judge_output_tokens * CAST(output_price_per_1k_tokens AS DOUBLE) / 1000.0)
AS cost_usd
```

The join condition between `judged_scenarios` and `bedrock_pricing` is:

```sql
judged_scenarios."llm-judge" = bedrock_pricing.model_id
```

## Notes

- Keep one row per model ID. If pricing changes, update the existing row and change `effective_date`.
- The pricing table uses OpenCSVSerde which reads all columns as strings — Athena queries should CAST numeric columns to DOUBLE for arithmetic.
- Historical pricing analysis is not currently supported. For audit purposes, rely on git history of this file.
