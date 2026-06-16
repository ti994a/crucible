# Future Ideas

Items explicitly deferred from the current iteration, captured here for future planning.

## Authentication & Authorization

- **Multi-user authentication** — Add a Cognito User Pool with login UI, per-user project ownership, and role-based access control (viewer, editor, admin). Currently all users share access to all projects.
- **Per-user project isolation** — S3 prefix-based IAM policies scoped to individual users or teams.

## UI Enhancements

- **Evaluation comparison UI** — In-browser visualization comparing two or more Judged_Scenario_Files side-by-side without requiring QuickSight.
- **Versioned config browser** — UI for browsing and comparing historical project.json versions (leveraging S3 versioning).
- **Cost estimation before execution** — Preview estimated cost (tokens × pricing) before triggering an evaluation run.

## Job Execution

- **Batch generation retry/resume** — If a generation job partially fails, allow resuming from where it left off rather than restarting the entire batch.
- **Webhook/SNS notification on job completion** — Notify users when long-running Fargate tasks complete, rather than requiring the browser to be open for polling.

## Policy Management

- **Policy validation on upload** — Validate that uploaded policy files are well-structured and contain all required data (e.g., presence of policy_id, proper Markdown formatting, sufficient detail for scenario generation). Surface warnings or errors before the user attempts generation.
- **Policy improvement suggestions** — Use an LLM to analyze uploaded policies and suggest structural improvements, missing details, or ambiguities that could lead to weak scenario generation.

## Scoring & Analytics

- **Custom scoring functions** — Allow users to define scoring logic beyond binary correctness (e.g., partial credit, weighted scoring per complexity stratum).
- **Scenario quality validation** — Automated checks that generated scenarios are coherent, internally consistent, and reference the correct policies.
