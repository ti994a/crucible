---
inclusion: auto
description: "Testing standards and rule to keep tests in sync with code changes"
---

# Testing Standards

## Rule: Keep Tests In Sync With Code

Whenever the project code changes, update or create corresponding tests in the same commit. Tests must never be allowed to drift out of sync with the implementation.

Specifically:
- **New function or module** → create unit tests covering core logic and edge cases
- **Modified function signature or behavior** → update existing tests to match
- **New data schema or schema change** → update property-based tests and validation tests
- **New API/interface** → add integration tests
- **Bug fix** → add a regression test proving the fix works
- **Deleted code** → remove corresponding dead tests

## Test Organization

```
frontend/
├── src/
│   ├── components/Foo.tsx
│   └── components/Foo.test.tsx        # Co-located unit tests
├── tests/
│   ├── property/                      # Property-based tests (fast-check)
│   ├── integration/                   # Integration tests
│   └── e2e/                           # End-to-end tests
fargate/
├── src/
│   ├── evaluator.py
│   └── ...
├── tests/
│   ├── unit/                          # Unit tests (pytest)
│   ├── property/                      # Property-based tests (Hypothesis)
│   ├── integration/                   # Integration tests (LocalStack)
│   └── e2e/                           # End-to-end tests
```

## Test Categories

### Unit Tests
- Test individual functions and classes in isolation
- Mock all external dependencies (S3, Bedrock, ECS)
- Fast — run in milliseconds
- Cover: validation logic, data transformations, scoring algorithms, filename generation, slug creation

### Property-Based Tests
- Use **Hypothesis** (Python) and **fast-check** (TypeScript)
- Test invariants that must hold for ALL valid inputs
- Minimum 100 iterations per property
- Cover: schema round-trips, ground truth consistency, unique ID generation, correctness scoring, metric computation, retry backoff

### Integration Tests
- Test full workflows with mocked AWS services
- Use **LocalStack** for S3, **moto** for Bedrock
- Cover: end-to-end generation flow, evaluation flow, progress file lifecycle, Cognito credential flow

### End-to-End Tests
- Test the complete system including UI interactions
- Use **Playwright** for browser automation
- Cover: project creation → policy upload → generation trigger → evaluation trigger → results in S3

## Frontend Testing (Vitest + React Testing Library + fast-check)

```typescript
// Unit test example
import { describe, it, expect } from "vitest";
import { generateSlug } from "../utils/slug";

describe("generateSlug", () => {
  it("converts spaces to hyphens", () => {
    expect(generateSlug("My Project")).toBe("my-project");
  });
});

// Property-based test example
import { fc } from "fast-check";

describe("scenario schema round-trip", () => {
  it("serializes and deserializes without loss", () => {
    fc.assert(fc.property(
      fc.record({
        "scenario-id": fc.string({ minLength: 1 }),
        "scenario-detail": fc.string(),
        "is-compliant": fc.boolean(),
        "non-compliant-reason": fc.string(),
      }),
      (scenario) => {
        const serialized = JSON.stringify(scenario);
        const deserialized = JSON.parse(serialized);
        expect(deserialized).toEqual(scenario);
      }
    ));
  });
});
```

## Backend Testing (pytest + Hypothesis)

```python
# Unit test example
def test_binary_correctness_scoring():
    assert score_correctness(judged_compliant=True, is_compliant=True) == True
    assert score_correctness(judged_compliant=False, is_compliant=True) == False

# Property-based test example
from hypothesis import given, strategies as st

@given(
    is_compliant=st.booleans(),
    judged_compliant=st.booleans(),
)
def test_correctness_is_equality(is_compliant, judged_compliant):
    """Feature: truepositive-eval-platform, Property 12: Binary correctness scoring"""
    result = score_correctness(judged_compliant, is_compliant)
    assert result == (judged_compliant == is_compliant)
```

## Key Properties to Test

| # | Property | Backend | Frontend |
|---|----------|---------|----------|
| 1 | Scenario schema round-trip | ✓ | ✓ |
| 2 | Ground truth label consistency (compliant → empty reason) | ✓ | ✓ |
| 3 | Unique scenario-id within batch | ✓ | — |
| 7 | ProjectConfig round-trip | ✓ | ✓ |
| 8 | JudgedScenario round-trip + token sum invariant | ✓ | ✓ |
| 9 | Original fields preserved in judged output | ✓ | — |
| 10 | N scenarios in = N judged out | ✓ | — |
| 11 | Deterministic output filename | ✓ | ✓ |
| 12 | Binary correctness scoring | ✓ | ✓ |
| 13 | Metric computation (accuracy, cost, percentiles) | ✓ | — |
| 14 | Retry backoff timing | ✓ | — |
| 15 | Unique project slug enforcement | — | ✓ |

## Running Tests

```bash
# Frontend
cd frontend && npm test                    # All tests
cd frontend && npm test -- --run           # Single run (no watch)
cd frontend && npm test -- --coverage      # With coverage

# Backend
cd fargate && pytest                       # All tests
cd fargate && pytest tests/unit/           # Unit only
cd fargate && pytest tests/property/       # Property-based only
cd fargate && pytest --cov=src             # With coverage

# E2E
cd frontend && npx playwright test         # End-to-end
```

## Coverage Requirements

- Unit test coverage: aim for 80%+ on business logic
- Property-based tests: 100 iterations minimum per property
- Integration tests: cover all happy-path workflows
- E2E tests: cover critical user journeys (create project → run evaluation → check results)
