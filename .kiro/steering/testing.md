---
inclusion: fileMatch
fileMatchPattern: "**/*.test.ts,**/*.test.tsx,**/*.spec.ts,**/test/**,**/tests/**,**/__tests__/**"
---

# Testing Standards

## Framework

- Use **Vitest** for unit and integration tests (fast, ESM-native, compatible with Jest API)
- Use **React Testing Library** for component tests
- Co-locate test files: `foo.ts` → `foo.test.ts`

## Test Categories

### Unit Tests
- Test individual functions and services in isolation
- Mock all external dependencies (S3, Bedrock)
- Focus on business logic: schema validation, scoring algorithms, policy selection

### Integration Tests
- Test full request/response cycles through the API layer
- Use mocked S3 (e.g., `aws-sdk-client-mock`) and Bedrock clients
- Verify JSON file reads/writes produce correct outputs

### Schema Tests
- Validate that generated JSON conforms to Scenario_Schema and Judged_Scenario_Schema
- Test edge cases: empty strings, missing fields, invalid types
- Verify round-trip: write → read → validate

## Mocking AWS Services

```typescript
import { mockClient } from "aws-sdk-client-mock";
import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";

const s3Mock = mockClient(S3Client);
const bedrockMock = mockClient(BedrockRuntimeClient);

beforeEach(() => {
  s3Mock.reset();
  bedrockMock.reset();
});
```

## Key Test Scenarios

### Scenario Generator
- Correct number of scenarios produced per batch
- Compliant/non-compliant ratio within tolerance
- Policies_Referenced appended to scenario-detail
- Unique scenario-ids within a batch
- Graceful failure handling (log and continue)

### Evaluator
- Judged_Scenario_File produced per (batch, model, params) combination
- Token counts recorded per invocation
- Retry behavior on throttling errors
- Parallel execution doesn't corrupt shared state

### Scorer
- Binary correctness: judged-compliant vs is-compliant
- True/false positive/negative classification
- Accuracy percentage calculation

## Test Data

- Keep fixture files in `__fixtures__/` directories
- Use minimal realistic examples from the sample scenario JSONs in the spec
- Generate test scenarios programmatically where variety matters

## Running Tests

```bash
npm test              # Run all tests
npm test -- --watch   # Watch mode during development
npm test -- --coverage # With coverage report
```
