---
inclusion: auto
description: "Rule to keep README.md updated whenever the project changes"
---

# README Maintenance

## Rule: Keep README.md Updated

Whenever the project changes in a meaningful way — new features, architecture changes, new dependencies, new workflows, or structural changes — update `README.md` at the project root to reflect the current state.

Specifically, update README.md when:
- A new component or service is added
- The architecture changes (new AWS services, data flow changes)
- The S3 folder structure changes
- New data schemas are introduced or existing ones change
- The tech stack changes (new dependencies, framework changes)
- The QuickSight dashboard visualizations change
- Setup or deployment steps change
- The project structure (directory layout) changes

The README should always accurately reflect:
- What the project does (purpose and value proposition)
- How the architecture works (with up-to-date Mermaid diagrams)
- The S3 folder structure
- Key data schemas (Scenario, Judged Scenario)
- The QuickSight dashboard visualizations
- How to get started (prerequisites, setup, usage)
- The tech stack
- How to run tests

Do NOT let the README become stale. If you change the system, change the README in the same commit.
