# Requirements Document

## Introduction

Every organization deploying LLMs for structured judgment tasks faces the same unsolved problem: which model should I use for my specific workload? Generic benchmarks measure general reasoning — they do not predict how a model performs when judging whether a clinical note is correctly coded, whether a federal contract clause satisfies FAR requirements, or whether a corporate sustainability report meets GRI disclosure standards.

TruePositive is an end-to-end, domain-agnostic LLM evaluation platform built on Amazon Bedrock. It takes any structured requirements catalog as input, generates complexity-stratified evaluation scenarios with embedded ground truth labels using the LLM-as-a-Judge methodology, runs them against any combination of models in the Bedrock model catalog, and produces data-driven cost/accuracy/latency recommendations — enabling teams to make empirically grounded model selection decisions.

The platform ingests structured rules or policy files provided as Markdown (e.g., NIST OSCAL catalogs, ICD-10 codes, GRI disclosure requirements, custom rulesets), and provides a Project-based UI for organizing work, managing prompts, and browsing all artifacts.

## Glossary

- **Platform**: The TruePositive evaluation system as a whole
- **Project**: A top-level organizational unit within the Platform that groups related policies, scenario batches, and judged scenarios; maps directly to an S3 folder
- **Project_Folder**: The S3-backed folder structure for a Project, containing subfolders for Policies, Scenario_Batches, and Judged_Scenarios
- **Policies**: The subfolder within a Project_Folder where uploaded Markdown Policy_Files are stored; also refers to the collection of structured rules, policies, or requirements provided as Markdown files that serve as the basis for scenario generation
- **Scenario_Batches**: The subfolder within a Project_Folder where generated scenario batches of varying complexities are stored
- **Judged_Scenarios**: The subfolder within a Project_Folder where judged scenario results (LLM evaluations of scenario batches) are stored
- **Policy_File**: A Markdown file uploaded to a Project's Policies folder containing rules or policy content used for scenario generation; each Policy_File must contain a unique policy_id
- **Scenario**: A generated evaluation prompt paired with ground truth labels and metadata, used to test model responses; represented as a JSON object conforming to the Scenario_Schema
- **Scenario_Schema**: The JSON structure defining a single scenario object with four fields: `scenario-id` (unique identifier string), `scenario-detail` (prose narrative describing a fictional organization and its relationship to referenced policies), `is-compliant` (boolean ground truth label), and `non-compliant-reason` (string explaining the specific policy violation for non-compliant scenarios, empty string for compliant scenarios)
- **Scenario_Batch**: A named collection of generated scenarios of a given complexity, stored as a JSON file containing an array of Scenario_Schema objects in a Project's Scenario_Batches, produced from the Project's policies using a Generation_Prompt and a selected Generation_LLM
- **Policies_Referenced**: The listing of policy identifiers (e.g., "policy_PE-11.2, policy_IA-4.8") appended at the end of a scenario-detail field, identifying which policies from the Policies were used by the LLM to generate that scenario
- **Judged_Scenario**: A single scenario object extended with judgment metadata produced when a Judgment_LLM evaluates that scenario; conforms to the Judged_Scenario_Schema
- **Judged_Scenario_Schema**: The JSON structure defining a single judged scenario object with all original Scenario_Schema fields (`scenario-id`, `scenario-detail`, `is-compliant`, `non-compliant-reason`) plus judgment fields: `judged-compliant` (boolean predicted label), `judged-compliant-reason` (string explaining the judgment, empty if judged compliant), `llm-judge-input-tokens` (integer input token count), `llm-judge-output-tokens` (integer output token count), `llm-judge-total-tokens` (integer total token count), `judged-dtm` (ISO 8601 timestamp of the judgment), `llm-judge` (string model identifier used), `llm-judge-temp` (number temperature parameter used), and `llm-judge-params` (object recording any other non-default parameters applied to the LLM for this invocation, e.g., extended thinking enabled for Amazon Nova models; empty object if only defaults were used)
- **Judged_Scenario_File**: A JSON file stored in the Judged_Scenarios containing a top-level object with a single `scenarios` key whose value is an array of Judged_Scenario_Schema objects; each file represents the output of evaluating one Scenario_Batch with one specific Judgment_LLM at one specific temperature parameter, and at any additional non-default settings
- **Complexity_Stratum**: A classification tier assigned to a scenario based on the number of policies per scenario, scenario length, and reasoning depth required
- **Ground_Truth_Label**: The expected correct answer embedded in a generated scenario, represented as the combination of the `is-compliant` boolean field and the `non-compliant-reason` string field in the Scenario_Schema; used to score model responses
- **Evaluation_Batch**: A collection of scenarios grouped for execution against one or more models, permanently associated with the Generation_Prompt used to produce it
- **Batch_Configuration**: The user-specified parameters that control scenario generation for a batch, including policies per scenario, scenario length, generation prompt, batch size, and compliant-to-non-compliant ratio
- **Generation_Prompt**: The user-authored prompt that is used to generate a given Scenario_Batch
- **Judgment_Prompt**: The user-authored structured prompt submitted to each selected Judgment_LLM during evaluation, containing a scenario and requesting a compliance judgment; authored and stored at the Project level
- **Generation_LLM**: The specific Amazon Bedrock model selected by the user to generate scenarios from policies using the Generation_Prompt
- **Judgment_LLM**: One or more Amazon Bedrock models selected by the user to evaluate scenarios using the Judgment_Prompt
- **Model_Configuration**: A specification of which Bedrock models to invoke and their per-model inference parameters (temperature, max tokens, etc.) and any applicable Model_Specific_Parameters; can be specified for both scenario generation (Generation_LLM) and scenario judgment (Judgment_LLMs)
- **Inference_Parameters**: Standard parameters applicable to all models (e.g., temperature, max tokens, top-p) that control generation behavior; specified independently per Judgment_LLM within a Model_Configuration
- **Model_Specific_Parameters**: Configuration options that apply only to certain model families based on their unique capabilities (e.g., deep reasoning enabling for Amazon Nova models); presented conditionally based on the selected model's supported features
- **Model_Capabilities**: The set of configurable features and parameters supported by a particular model family, used by the Platform to determine which Model_Specific_Parameters to present for a given Scenario generator or Judgment_LLM
- **Evaluation_Run**: A single execution of an Evaluation_Batch against a specific Model_Configuration, producing raw results
- **Metric_Report**: The computed cost, accuracy, and latency measurements produced after an Evaluation_Run completes
- **Scenario_Generator**: The subsystem that uses a Generation_LLM to create complexity-stratified scenarios from Policies content stored in S3
- **Evaluator**: The subsystem that executes scenarios against Judgment_LLMs and collects responses
- **Scorer**: The subsystem that compares model responses to Ground_Truth_Labels and computes accuracy metrics
- **Evaluation_Job**: A unit of parallel work within an Evaluation_Run representing the execution of an Evaluation_Batch against a single model; multiple Evaluation_Jobs run concurrently across models
- **Progress_Dashboard**: A real-time interface displaying per-model evaluation job status, completion percentage, and error counts during parallel evaluation execution
- **Project_Browser**: The UI component that presents the S3 folder tree and a read/write pane for viewing and editing selected file contents
- **Project_Manager**: The UI component that supports creating and deleting Projects

## Requirements

### Requirement 1: Policy Upload

**User Story:** As a platform user, I want to upload Markdown policy files into my Project's Policies in S3, so that the platform can use them as the foundation for generating evaluation scenarios.

#### Acceptance Criteria

1. WHEN a user uploads one or more Markdown files via the Project_Browser, THE Platform SHALL store them in the Project's Policies in S3.
2. THE Platform SHALL support Policy_Files from any domain without requiring domain-specific configuration.
3. WHEN a Policy_File is uploaded, THE Platform SHALL record metadata including source filename, upload timestamp, and file size.
4. THE Platform SHALL require each Policy_File to contain a unique policy_id that distinguishes it from all other Policy_Files within the same Project.

### Requirement 2: Scenario Generation Configuration

**User Story:** As a platform user, I want to configure the complexity and composition of generated scenario batches, so that I can control the difficulty and variety of evaluation scenarios.

#### Acceptance Criteria

1. WHEN a user initiates scenario generation, THE Platform SHALL require the user to specify a Batch_Configuration containing: number of policies per scenario, scenario length, Generation_Prompt, batch size, and compliant-to-non-compliant ratio.
2. WHEN the user specifies the number of policies per scenario, THE Scenario_Generator SHALL select that many policies from the Policies to entangle within each generated scenario and list them as a Policies_Referenced annotation at the end of the scenario-detail field.
3. WHEN the user specifies a scenario length, THE Scenario_Generator SHALL produce scenarios of the specified length, introducing density of detail proportional to that length.
4. THE Platform SHALL accept a user-authored Generation_Prompt that instructs the Generation_LLM on how to produce scenarios.
5. WHEN the user specifies a batch size and compliant-to-non-compliant ratio, THE Scenario_Generator SHALL produce the specified total number of scenarios distributed according to the specified ratio within a tolerance of plus or minus 5 percent.
6. THE Platform SHALL permanently associate each generated Evaluation_Batch with the exact Batch_Configuration and Generation_Prompt used to produce it.
7. WHEN scenario generation completes, THE Scenario_Generator SHALL store the resulting Scenario_Batch (a JSON file containing an array of Scenario_Schema objects) in the Project's Scenario_Batches.

### Requirement 3: Complexity-Stratified Scenario Generation

**User Story:** As a platform user, I want the platform to generate realistic and complex evaluation scenarios with embedded ground truth labels, so that I can assess model performance across varying difficulty levels.

#### Acceptance Criteria

1. WHEN a user initiates scenario generation for a set of Policies, THE Scenario_Generator SHALL produce one batch of scenarios for each user-provided Complexity_Stratum.
2. THE Scenario_Generator SHALL assign each generated scenario a Complexity_Stratum based on the number of policies referenced and the scenario length.
3. WHEN generating scenarios, THE Scenario_Generator SHALL produce each scenario as a JSON object conforming to the Scenario_Schema, containing a unique scenario-id, a scenario-detail narrative, an is-compliant boolean Ground_Truth_Label, and a non-compliant-reason string.
4. THE Scenario_Generator SHALL use the user-selected Generation_LLM via Amazon Bedrock to generate scenario content from the policy rules and the user-supplied Generation_Prompt.
5. WHEN generating a scenario, THE Scenario_Generator SHALL append a Policies_Referenced listing at the end of the scenario-detail field identifying all policy identifiers from the Policies that are entangled in that scenario.
6. IF the Scenario_Generator fails to produce a valid scenario for a given rule combination, THEN THE Scenario_Generator SHALL log the failure with the rule identifiers and reason, and continue generating remaining scenarios.
7. THE Scenario_Generator SHALL assign a unique scenario-id string to each generated scenario within a batch.

### Requirement 4: Ground Truth Label Embedding

**User Story:** As a platform user, I want each generated scenario to include a verifiable ground truth answer, so that model responses can be automatically scored for accuracy.

#### Acceptance Criteria

1. THE Scenario_Generator SHALL embed exactly one Ground_Truth_Label per generated scenario, consisting of the `is-compliant` boolean field and the `non-compliant-reason` string field.
2. WHEN a scenario is labeled compliant (is-compliant is true), THE Scenario_Generator SHALL set the non-compliant-reason field to an empty string.
3. WHEN a scenario is labeled non-compliant (is-compliant is false), THE Scenario_Generator SHALL populate the non-compliant-reason field with a specific explanation identifying which policy rule or rules is/are violated, quoting the problematic detail from the scenario-detail narrative.

### Requirement 5: Scenario Batch File Format and Storage

**User Story:** As a platform user, I want scenario batches to be stored in a well-defined JSON format, so that they are portable, inspectable, and consistently structured for downstream processing.

#### Acceptance Criteria

1. THE Scenario_Generator SHALL store each Scenario_Batch as a single JSON file containing an array of Scenario_Schema objects.
2. THE Scenario_Batch SHALL serialize each scenario as a JSON object with exactly four fields: `scenario-id` (string), `scenario-detail` (string), `is-compliant` (boolean), and `non-compliant-reason` (string).
3. THE Scenario_Generator SHALL assign each scenario within a Scenario_Batch a unique `scenario-id` string value.
4. THE Scenario_Batch SHALL be valid JSON parseable by any standard JSON parser.
5. WHEN a Scenario_Batch is read by the Evaluator, THE Evaluator SHALL validate that each object in the array conforms to the Scenario_Schema before processing.
6. IF a Scenario_Batch contains objects that do not conform to the Scenario_Schema, THEN THE Platform SHALL reject the file and return a descriptive error identifying the non-conforming entries.

### Requirement 6: Model Configuration and Selection

**User Story:** As a platform user, I want to select models for both scenario generation and scenario judgment, and configure per-model parameters including model-specific features, so that I can control which LLMs are used at each phase of the evaluation pipeline and fine-tune their behavior individually.

#### Acceptance Criteria

1. THE Platform SHALL present a list of available models from the Amazon Bedrock model catalog.
2. WHEN a user selects a model for scenario generation, THE Platform SHALL store the selection as the Generation_LLM for the Project.
3. WHEN a user selects one or more models for scenario judgment, THE Platform SHALL store the selection as the Judgment_LLMs in a Model_Configuration.
4. THE Platform SHALL clearly distinguish between the Generation_LLM selection (used for generating scenarios from policies) and the Judgment_LLM selection (used for evaluating generated scenarios).
5. WHEN a user configures a Model_Configuration, THE Platform SHALL allow the user to specify Inference_Parameters independently for each Judgment_LLM in the configuration.
6. THE Platform SHALL store Inference_Parameters (temperature, max tokens, top-p) per Judgment_LLM, not as a shared setting across all models in a Model_Configuration.
7. IF a user does not specify Inference_Parameters for a Judgment_LLM, THEN THE Platform SHALL apply default parameter values specific to that model.
8. THE Platform SHALL allow a user to select any combination of Amazon Bedrock models as Judgment_LLMs within a single Model_Configuration.
9. WHEN a user selects a Judgment_LLM, THE Platform SHALL query the Model_Capabilities for that model and present applicable Model_Specific_Parameters as additional configuration options.
10. WHEN a Judgment_LLM supports Model_Specific_Parameters (e.g., deep reasoning enabling for Amazon Nova models), THE Platform SHALL allow the user to enable or configure those parameters for that specific model.
11. THE Platform SHALL present Model_Specific_Parameters only for models whose Model_Capabilities include that feature, hiding inapplicable options from models that do not support them.
12. WHEN a user enables or configures Model_Specific_Parameters for a Judgment_LLM, THE Platform SHALL persist those settings as part of the Model_Configuration and apply them during Evaluation_Runs.

### Requirement 7: Batch Evaluation Execution

**User Story:** As a platform user, I want to run batches of scenarios against my selected models as structured judgment prompts executed in parallel across models with real-time progress tracking, so that I can collect compliance predictions, token usage, and latency data efficiently.

#### Acceptance Criteria

1. WHEN a user initiates an Evaluation_Run, THE Evaluator SHALL send each scenario in the Evaluation_Batch to each Judgment_LLM specified in the Model_Configuration as a structured Judgment_Prompt.
2. THE Evaluator SHALL record each Judgment_LLM's response as a `judged-compliant` boolean (the predicted compliance label) and a `judged-compliant-reason` string (the model's reasoning for non-compliant judgments, empty string for compliant judgments) for each scenario.
3. THE Evaluator SHALL record per-invocation token usage as `llm-judge-input-tokens`, `llm-judge-output-tokens`, and `llm-judge-total-tokens` (integer counts) for each scenario-model invocation.
4. THE Evaluator SHALL record the judgment timestamp as a `judged-dtm` ISO 8601 datetime for each scenario-model invocation.
5. THE Evaluator SHALL record the end-to-end response latency for each scenario-model invocation.
6. WHEN an Evaluation_Run includes multiple Judgment_LLMs, THE Evaluator SHALL execute Evaluation_Jobs in parallel across models, with each model's scenarios processed as an independent Evaluation_Job.
7. WHEN an Evaluation_Job completes for a specific Judgment_LLM at a specific temperature parameter against a specific Scenario_Batch, THE Evaluator SHALL produce a single Judged_Scenario_File conforming to the Judged_Scenario_Schema and store it in the Project's Judged_Scenarios.
8. THE Evaluator SHALL produce one separate Judged_Scenario_File for each unique combination of Judgment_LLM, Inference_Parameters (temperature, top-k), Model_Specific_Parameters, and Scenario_Batch.
9. WHILE an Evaluation_Run is in progress, THE Progress_Dashboard SHALL display real-time status for each Evaluation_Job including: model name, number of completed invocations, number of remaining invocations, number of failures, and elapsed time.
10. WHILE an Evaluation_Run is in progress, THE Progress_Dashboard SHALL update job status at an interval of no more than five seconds.
11. IF a model invocation fails due to throttling or a transient error, THEN THE Evaluator SHALL retry the invocation using exponential backoff with a maximum of three retry attempts.
12. IF a model invocation fails after all retry attempts, THEN THE Evaluator SHALL record the failure and continue processing remaining scenarios.
13. THE Evaluator SHALL execute scenario-model invocations concurrently within each Evaluation_Job up to a configurable per-model concurrency limit to optimize throughput.

### Requirement 8: Response Scoring

**User Story:** As a platform user, I want model responses to be automatically compared against ground truth labels, so that I can measure accuracy without manual review.

#### Acceptance Criteria

1. WHEN an Evaluation_Run completes and a Judged_Scenario_File is produced, THE Scorer SHALL compare the `judged-compliant` field to the `is-compliant` field for each Judged_Scenario in the file.
2. THE Scorer SHALL compute a binary correctness score (correct or incorrect) for each scenario by determining whether `judged-compliant` matches `is-compliant`.
3. WHEN `judged-compliant` is false and `is-compliant` is false, THE Scorer SHALL additionally assess semantic equivalence between the `judged-compliant-reason` and the `non-compliant-reason` to determine reasoning accuracy.
4. WHEN a Ground_Truth_Label has a confidence indicator of subjective, THE Scorer SHALL use an LLM-based judge to assess semantic equivalence between the `judged-compliant-reason` and the `non-compliant-reason`.
5. THE Scorer SHALL record the scoring rationale for each scenario-model response pair.

### Requirement 9: QuickSight Analytics Dashboard

**User Story:** As a platform user, I want a QuickSight dashboard with striking visual analytical output that reads directly from the judged scenario JSON files in S3, so that I can visually compare model performance and make data-driven model selection decisions.

#### Acceptance Criteria

1. THE Platform SHALL provide an Amazon QuickSight dashboard that reads Judged_Scenario_Files directly from the Project's Judged_Scenarios folder in S3.
2. THE Dashboard SHALL provide a Project selector control that, when changed, refreshes all visualizations to display data for the selected Project.
3. THE Dashboard SHALL display a confusion matrix per Judgment_LLM showing true positives, true negatives, false positives, and false negatives.
4. THE Dashboard SHALL display a cost vs. accuracy scatter plot with one data point per unique Judgment_LLM + parameter combination, plotting estimated cost (from token usage) against accuracy percentage.
5. THE Dashboard SHALL display accuracy broken down by Complexity_Stratum per model, showing how each model performs as scenario complexity increases.
6. THE Dashboard SHALL display false positive rate and false negative rate breakdowns per model, enabling identification of model bias toward over-flagging or under-flagging non-compliance.
7. THE Dashboard SHALL display a model ranking table sorted by user-selectable metric (accuracy, cost, latency, or F1 score).
8. THE Dashboard SHALL display a cost-to-achieve-X%-accuracy threshold analysis showing, for each model, the estimated cost required to achieve various accuracy targets (e.g., 90%, 95%, 99%) based on observed performance.
9. THE Dashboard SHALL compute estimated cost per model using input and output token counts from the Judged_Scenario_Files multiplied by published Bedrock per-token pricing.
10. THE Dashboard SHALL compute latency metrics (mean, median, p95, p99) per model from the judged-dtm timestamps and scenario invocation timing data.
11. WHEN new Judged_Scenario_Files are written to S3, THE Dashboard SHALL reflect the updated data upon the next refresh or scheduled data ingestion cycle.

### Requirement 10: Evaluation Persistence and Reproducibility

**User Story:** As a platform user, I want my evaluation runs and results to be persisted, so that I can review historical data and reproduce previous evaluations.

#### Acceptance Criteria

1. THE Platform SHALL persist all Evaluation_Runs, including the Policies version, scenario set, Batch_Configuration, Generation_Prompt, Model_Configurations, and raw results.
2. WHEN a user requests to reproduce a previous Evaluation_Run, THE Platform SHALL re-execute the same scenarios against the same Model_Configurations with the same inference parameters.
3. THE Platform SHALL enable S3 versioning on the Project_Folder so that changes to Policy_Files, prompts, and other artifacts are automatically tracked over time and previous versions are retained.

### Requirement 11: Project Management

**User Story:** As a platform user, I want to create and manage Projects stored entirely in S3, so that I can organize my evaluation work into simple, self-contained folder structures.

#### Acceptance Criteria

1. WHEN a user creates a new Project, THE Platform SHALL create a corresponding S3 folder and provision the required subfolders: Policies, Scenario_Batches, and Judged_Scenarios.
2. THE Platform SHALL store all project configuration — metadata, model configurations, generation prompt, and judgment prompt — in a single structured JSON file (`project.json`) within the Project's S3 folder.
3. THE Platform SHALL display a list of all existing Projects with their name, description, and creation date.
4. WHEN a user deletes a Project, THE Platform SHALL prompt for confirmation before removing the Project's S3 folder and all its contents.
5. THE Platform SHALL enforce unique Project names across the Platform to prevent S3 folder collisions.

### Requirement 12: Project Navigation and Browsing

**User Story:** As a platform user, I want to navigate the S3 folder tree through the UI and view or edit the contents of any selected file in a read/write pane, so that I can manage all project artifacts in one place.

#### Acceptance Criteria

1. THE UI SHALL present the S3 folder structure as a navigable tree, allowing the user to expand and browse Projects and their subfolders.
2. WHEN a user selects a file in the S3 tree, THE UI SHALL display the file contents in a read/write pane.
3. WHEN a user edits file contents in the read/write pane and saves, THE Platform SHALL write the updated contents back to the corresponding S3 object.
4. THE UI SHALL allow users to upload new files directly into any folder in the S3 tree.
5. THE UI SHALL allow users to delete files from any folder with a confirmation prompt.
6. THE UI SHALL provide breadcrumb navigation showing the current location within the S3 tree.

### Requirement 13: Prompt Management

**User Story:** As a platform user, I want to author and manage two distinct prompts per Project — a Generation_Prompt for scenario creation and a Judgment_Prompt for scenario evaluation — stored as files in S3.

#### Acceptance Criteria

1. THE Platform SHALL store the Generation_Prompt and Judgment_Prompt as fields within the Project's `project.json` file.
2. THE Platform SHALL allow a user to author, edit, and save prompts via the read/write pane in the UI.
3. THE Platform SHALL rely on S3 versioning to automatically retain previous versions of `project.json` (and thus prompt history).
4. IF a user attempts to initiate scenario generation without a saved Generation_Prompt, THEN THE Platform SHALL prevent the action and display a message requesting the user to author a Generation_Prompt first.
5. IF a user attempts to initiate an Evaluation_Run without a saved Judgment_Prompt, THEN THE Platform SHALL prevent the action and display a message requesting the user to author a Judgment_Prompt first.

### Requirement 14: Judged Scenario File Format and Schema

**User Story:** As a platform user, I want judged scenario results to be stored in a well-defined JSON format with complete metadata, so that I can trace each judgment back to its source scenario, model, parameters, and timestamp.

#### Acceptance Criteria

1. THE Evaluator SHALL store each Judged_Scenario_File as a JSON object with a single top-level key `scenarios` whose value is an array of Judged_Scenario_Schema objects.
2. THE Judged_Scenario_Schema SHALL include all original Scenario_Schema fields preserved unchanged: `scenario-id` (string), `scenario-detail` (string), `is-compliant` (boolean), and `non-compliant-reason` (string).
3. THE Judged_Scenario_Schema SHALL include the judgment response fields: `judged-compliant` (boolean representing the LLM's predicted compliance label) and `judged-compliant-reason` (string containing the LLM's reasoning for non-compliant judgments, empty string for compliant judgments).
4. THE Judged_Scenario_Schema SHALL include per-invocation token usage fields: `llm-judge-input-tokens` (integer), `llm-judge-output-tokens` (integer), and `llm-judge-total-tokens` (integer equal to input plus output).
5. THE Judged_Scenario_Schema SHALL include the `judged-dtm` field as an ISO 8601 timestamp string recording when the judgment was produced.
6. THE Judged_Scenario_Schema SHALL include the `llm-judge` field (string) recording the model identifier used for the judgment, the `llm-judge-temp` field (number) recording the temperature parameter used for the invocation, and the `llm-judge-params` field (object) recording any other non-default parameters applied to the LLM for this invocation (empty object if only defaults were used).
7. THE Judged_Scenario_File SHALL be valid JSON parseable by any standard JSON parser.
8. WHEN a Scenario_Batch of N scenarios is evaluated, THE resulting Judged_Scenario_File SHALL contain exactly N Judged_Scenario_Schema objects in the `scenarios` array (one per input scenario).
9. IF a Judged_Scenario_File is read for scoring or analysis, THE Platform SHALL validate that each object in the `scenarios` array conforms to the Judged_Scenario_Schema before processing.
10. IF a Judged_Scenario_File contains objects that do not conform to the Judged_Scenario_Schema, THEN THE Platform SHALL reject the file and return a descriptive error identifying the non-conforming entries.
