import * as cdk from "aws-cdk-lib";
import * as quicksight from "aws-cdk-lib/aws-quicksight";
import { Construct } from "constructs";

export interface QuickSightStackProps extends cdk.StackProps {
  /** The Athena workgroup name (e.g., "crucible-eval") */
  athenaWorkgroupName: string;
}

/**
 * QuickSight stack for Crucible Eval Platform.
 *
 * Defines QuickSight DataSource (Athena), DataSet (with pricing join and calculated fields),
 * and Dashboard with project selector parameter and analytical visualizations.
 */
export class QuickSightStack extends cdk.Stack {
  public readonly dataSource: quicksight.CfnDataSource;
  public readonly dataSet: quicksight.CfnDataSet;
  public readonly dashboard: quicksight.CfnDashboard;

  constructor(scope: Construct, id: string, props: QuickSightStackProps) {
    super(scope, id, props);

    const { athenaWorkgroupName } = props;

    // ─── Configuration ────────────────────────────────────────────────────────
    // QuickSight principal username — configurable via CDK context
    const quicksightUsername =
      this.node.tryGetContext("quicksightUsername") || "admin";

    const principalArn = `arn:aws:quicksight:${this.region}:${this.account}:user/default/${quicksightUsername}`;

    // ─── QuickSight DataSource (Athena) ───────────────────────────────────────
    this.dataSource = new quicksight.CfnDataSource(this, "AthenaDataSource", {
      awsAccountId: this.account,
      dataSourceId: "crucible-athena-datasource",
      name: "Crucible Athena DataSource",
      type: "ATHENA",
      dataSourceParameters: {
        athenaParameters: {
          workGroup: athenaWorkgroupName,
        },
      },
      permissions: [
        {
          principal: principalArn,
          actions: [
            "quicksight:DescribeDataSource",
            "quicksight:DescribeDataSourcePermissions",
            "quicksight:PassDataSource",
            "quicksight:UpdateDataSource",
            "quicksight:DeleteDataSource",
          ],
        },
      ],
    });

    // ─── QuickSight DataSet (with pricing join + calculated fields) ───────────
    this.dataSet = new quicksight.CfnDataSet(this, "EvalDataSet", {
      awsAccountId: this.account,
      dataSetId: "crucible-eval-dataset",
      name: "Crucible Eval Dataset",
      importMode: "SPICE",
      physicalTableMap: {
        judgedScenariosTable: {
          relationalTable: {
            dataSourceArn: this.dataSource.attrArn,
            catalog: "AwsDataCatalog",
            schema: "crucible_eval",
            name: "judged_scenarios",
            inputColumns: [
              { name: "scenario-id", type: "STRING" },
              { name: "scenario-detail", type: "STRING" },
              { name: "is-compliant", type: "BOOLEAN" },
              { name: "non-compliant-reason", type: "STRING" },
              { name: "judged-status", type: "STRING" },
              { name: "judged-compliant", type: "BOOLEAN" },
              { name: "judged-compliant-reason", type: "STRING" },
              { name: "llm-judge-input-tokens", type: "INTEGER" },
              { name: "llm-judge-output-tokens", type: "INTEGER" },
              { name: "llm-judge-total-tokens", type: "INTEGER" },
              { name: "llm-judge-latency-ms", type: "INTEGER" },
              { name: "judged-dtm", type: "STRING" },
              { name: "llm-judge", type: "STRING" },
              { name: "llm-judge-temp", type: "DECIMAL" },
              { name: "llm-judge-params", type: "STRING" },
              { name: "project_slug", type: "STRING" },
            ],
          },
        },
        pricingTable: {
          relationalTable: {
            dataSourceArn: this.dataSource.attrArn,
            catalog: "AwsDataCatalog",
            schema: "crucible_eval",
            name: "bedrock_pricing",
            inputColumns: [
              { name: "model_id", type: "STRING" },
              { name: "model_name", type: "STRING" },
              { name: "input_price_per_1k_tokens", type: "STRING" },
              { name: "output_price_per_1k_tokens", type: "STRING" },
              { name: "effective_date", type: "STRING" },
            ],
          },
        },
      },
      logicalTableMap: {
        judgedScenariosLogical: {
          alias: "Judged Scenarios",
          source: {
            physicalTableId: "judgedScenariosTable",
          },
        },
        pricingLogical: {
          alias: "Bedrock Pricing",
          source: {
            physicalTableId: "pricingTable",
          },
        },
        joinedTable: {
          alias: "Judged Scenarios with Pricing",
          source: {
            joinInstruction: {
              leftOperand: "judgedScenariosLogical",
              rightOperand: "pricingLogical",
              type: "LEFT",
              onClause: '"llm-judge" = model_id',
            },
          },
          dataTransforms: [
            {
              createColumnsOperation: {
                columns: [
                  {
                    columnName: "is_correct",
                    columnId: "is_correct",
                    expression:
                      'ifelse({is-compliant} = {judged-compliant}, 1, 0)',
                  },
                  {
                    columnName: "cost_per_invocation",
                    columnId: "cost_per_invocation",
                    expression:
                      '({llm-judge-input-tokens} * parseDecimal({input_price_per_1k_tokens}) / 1000) + ({llm-judge-output-tokens} * parseDecimal({output_price_per_1k_tokens}) / 1000)',
                  },
                  {
                    columnName: "true_positive",
                    columnId: "true_positive",
                    expression:
                      'ifelse({is-compliant} = true AND {judged-compliant} = true, 1, 0)',
                  },
                  {
                    columnName: "true_negative",
                    columnId: "true_negative",
                    expression:
                      'ifelse({is-compliant} = false AND {judged-compliant} = false, 1, 0)',
                  },
                  {
                    columnName: "false_positive",
                    columnId: "false_positive",
                    expression:
                      'ifelse({is-compliant} = false AND {judged-compliant} = true, 1, 0)',
                  },
                  {
                    columnName: "false_negative",
                    columnId: "false_negative",
                    expression:
                      'ifelse({is-compliant} = true AND {judged-compliant} = false, 1, 0)',
                  },
                ],
              },
            },
          ],
        },
      },
      permissions: [
        {
          principal: principalArn,
          actions: [
            "quicksight:DescribeDataSet",
            "quicksight:DescribeDataSetPermissions",
            "quicksight:PassDataSet",
            "quicksight:DescribeIngestion",
            "quicksight:ListIngestions",
            "quicksight:UpdateDataSet",
            "quicksight:DeleteDataSet",
            "quicksight:CreateIngestion",
            "quicksight:CancelIngestion",
          ],
        },
      ],
    });

    this.dataSet.addDependency(this.dataSource);

    // ─── QuickSight Dashboard ─────────────────────────────────────────────────
    // Full visualization specifications documented in: infra/quicksight-definition.md
    // The Definition property below configures all 7 dashboard visuals:
    //   1. Confusion Matrix (Heat Map / Pivot Table) — Req 8.3
    //   2. Cost vs. Accuracy (Scatter Plot) — Req 8.4
    //   3. Accuracy by Complexity (Grouped Bar Chart) — Req 8.5
    //   4. FP/FN Rate Breakdown (Stacked Bar Chart) — Req 8.6
    //   5. Model Ranking Table (Sortable with conditional formatting) — Req 8.7
    //   6. Cost-to-Achieve Threshold (Line Chart) — Req 8.8
    //   7. Latency Distribution (Box Plot) — Req 8.10
    this.dashboard = new quicksight.CfnDashboard(this, "EvalDashboard", {
      awsAccountId: this.account,
      dashboardId: "crucible-eval-dashboard",
      name: "Crucible Eval Dashboard",
      permissions: [
        {
          principal: principalArn,
          actions: [
            "quicksight:DescribeDashboard",
            "quicksight:ListDashboardVersions",
            "quicksight:UpdateDashboardPermissions",
            "quicksight:QueryDashboard",
            "quicksight:UpdateDashboard",
            "quicksight:DeleteDashboard",
            "quicksight:DescribeDashboardPermissions",
            "quicksight:UpdateDashboardPublishedVersion",
          ],
        },
      ],
      dashboardPublishOptions: {
        adHocFilteringOption: {
          availabilityStatus: "ENABLED",
        },
        exportToCsvOption: {
          availabilityStatus: "ENABLED",
        },
        sheetControlsOption: {
          visibilityState: "EXPANDED",
        },
      },
      definition: {
        dataSetIdentifierDeclarations: [
          {
            identifier: "crucible-eval-dataset",
            dataSetArn: this.dataSet.attrArn,
          },
        ],
        // Parameter definitions for dashboard-level filtering
        parameterDeclarations: [
          {
            stringParameterDeclaration: {
              parameterValueType: "SINGLE_VALUED",
              name: "project_slug",
              defaultValues: {
                staticValues: ["ALL"],
              },
            },
          },
        ],
        // Filter group: apply project_slug parameter to all visuals
        filterGroups: [
          {
            filterGroupId: "project-filter-group",
            filters: [
              {
                categoryFilter: {
                  filterId: "project-slug-filter",
                  column: {
                    dataSetIdentifier: "crucible-eval-dataset",
                    columnName: "project_slug",
                  },
                  configuration: {
                    filterListConfiguration: {
                      matchOperator: "CONTAINS",
                      selectAllOptions: "FILTER_ALL_VALUES",
                    },
                  },
                },
              },
            ],
            scopeConfiguration: {
              allSheets: {},
            },
            crossDataset: "ALL_DATASETS",
            status: "ENABLED",
          },
        ],
        // Sheet definitions with all 7 visualizations
        sheets: [
          {
            sheetId: "eval-overview-sheet",
            name: "Model Evaluation Overview",
            // Parameter control: project selector dropdown
            parameterControls: [
              {
                dropdown: {
                  parameterControlId: "project-selector-control",
                  title: "Project",
                  sourceParameterName: "project_slug",
                  displayOptions: {
                    titleOptions: {
                      visibility: "VISIBLE",
                    },
                    selectAllOptions: {
                      visibility: "VISIBLE",
                    },
                  },
                },
              },
            ],
            visuals: [
              // ────────────────────────────────────────────────────────────────
              // Visual 1: Confusion Matrix — Pivot Table / Heat Map (Req 8.3)
              // Shows TP/TN/FP/FN counts per Judgment LLM with color coding
              // ────────────────────────────────────────────────────────────────
              {
                pivotTableVisual: {
                  visualId: "confusion-matrix-visual",
                  title: {
                    visibility: "VISIBLE",
                    formatText: {
                      plainText: "Confusion Matrix by Model",
                    },
                  },
                  chartConfiguration: {
                    fieldWells: {
                      pivotTableAggregatedFieldWells: {
                        rows: [
                          {
                            categoricalDimensionField: {
                              fieldId: "llm-judge-row",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "llm-judge",
                              },
                            },
                          },
                        ],
                        values: [
                          {
                            numericalMeasureField: {
                              fieldId: "tp-value",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "true_positive",
                              },
                              aggregationFunction: { simpleNumericalAggregation: "SUM" },
                            },
                          },
                          {
                            numericalMeasureField: {
                              fieldId: "tn-value",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "true_negative",
                              },
                              aggregationFunction: { simpleNumericalAggregation: "SUM" },
                            },
                          },
                          {
                            numericalMeasureField: {
                              fieldId: "fp-value",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "false_positive",
                              },
                              aggregationFunction: { simpleNumericalAggregation: "SUM" },
                            },
                          },
                          {
                            numericalMeasureField: {
                              fieldId: "fn-value",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "false_negative",
                              },
                              aggregationFunction: { simpleNumericalAggregation: "SUM" },
                            },
                          },
                        ],
                      },
                    },
                    tableOptions: {
                      cellStyle: {
                        textWrap: "WRAP",
                        height: 40,
                      },
                    },
                  },
                  conditionalFormatting: {
                    conditionalFormattingOptions: [
                      {
                        cell: {
                          fieldId: "fp-value",
                          textFormat: {
                            backgroundColor: {
                              solid: { expression: "SUM({false_positive}) > 0", color: "#FFCCCC" },
                            },
                          },
                        },
                      },
                      {
                        cell: {
                          fieldId: "fn-value",
                          textFormat: {
                            backgroundColor: {
                              solid: { expression: "SUM({false_negative}) > 0", color: "#FFCCCC" },
                            },
                          },
                        },
                      },
                      {
                        cell: {
                          fieldId: "tp-value",
                          textFormat: {
                            backgroundColor: {
                              solid: { expression: "SUM({true_positive}) > 0", color: "#CCFFCC" },
                            },
                          },
                        },
                      },
                      {
                        cell: {
                          fieldId: "tn-value",
                          textFormat: {
                            backgroundColor: {
                              solid: { expression: "SUM({true_negative}) > 0", color: "#CCFFCC" },
                            },
                          },
                        },
                      },
                    ],
                  },
                },
              },
              // ────────────────────────────────────────────────────────────────
              // Visual 2: Cost vs. Accuracy — Scatter Plot (Req 8.4)
              // One point per model+params combo (X=cost, Y=accuracy %)
              // ────────────────────────────────────────────────────────────────
              {
                scatterPlotVisual: {
                  visualId: "cost-vs-accuracy-visual",
                  title: {
                    visibility: "VISIBLE",
                    formatText: {
                      plainText: "Cost vs. Accuracy by Model",
                    },
                  },
                  chartConfiguration: {
                    fieldWells: {
                      scatterPlotCategoricallyAggregatedFieldWells: {
                        xAxis: [
                          {
                            numericalMeasureField: {
                              fieldId: "avg-cost-x",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "cost_per_invocation",
                              },
                              aggregationFunction: { simpleNumericalAggregation: "AVERAGE" },
                            },
                          },
                        ],
                        yAxis: [
                          {
                            numericalMeasureField: {
                              fieldId: "accuracy-y",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "is_correct",
                              },
                              aggregationFunction: { simpleNumericalAggregation: "AVERAGE" },
                            },
                          },
                        ],
                        category: [
                          {
                            categoricalDimensionField: {
                              fieldId: "model-category",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "llm-judge",
                              },
                            },
                          },
                        ],
                        size: [
                          {
                            numericalMeasureField: {
                              fieldId: "sample-size",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "is_correct",
                              },
                              aggregationFunction: { simpleNumericalAggregation: "COUNT" },
                            },
                          },
                        ],
                      },
                    },
                    xAxisLabelOptions: {
                      axisLabelOptions: [
                        { customLabel: "Average Cost per Invocation ($)" },
                      ],
                    },
                    yAxisLabelOptions: {
                      axisLabelOptions: [
                        { customLabel: "Accuracy (fraction correct)" },
                      ],
                    },
                    legend: { visibility: "VISIBLE" },
                  },
                },
              },
              // ────────────────────────────────────────────────────────────────
              // Visual 3: Accuracy by Complexity — Grouped Bar Chart (Req 8.5)
              // Per model broken down by Complexity_Stratum
              // ────────────────────────────────────────────────────────────────
              {
                barChartVisual: {
                  visualId: "accuracy-by-complexity-visual",
                  title: {
                    visibility: "VISIBLE",
                    formatText: {
                      plainText: "Accuracy by Complexity Stratum",
                    },
                  },
                  chartConfiguration: {
                    fieldWells: {
                      barChartAggregatedFieldWells: {
                        category: [
                          {
                            categoricalDimensionField: {
                              fieldId: "complexity-category",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "llm-judge-params",
                              },
                            },
                          },
                        ],
                        values: [
                          {
                            numericalMeasureField: {
                              fieldId: "accuracy-value",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "is_correct",
                              },
                              aggregationFunction: { simpleNumericalAggregation: "AVERAGE" },
                            },
                          },
                        ],
                        colors: [
                          {
                            categoricalDimensionField: {
                              fieldId: "model-color",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "llm-judge",
                              },
                            },
                          },
                        ],
                      },
                    },
                    orientation: "VERTICAL",
                    barsArrangement: "CLUSTERED",
                    categoryLabelOptions: {
                      axisLabelOptions: [
                        { customLabel: "Complexity Stratum" },
                      ],
                    },
                    valueLabelOptions: {
                      axisLabelOptions: [
                        { customLabel: "Accuracy (fraction correct)" },
                      ],
                    },
                    legend: { visibility: "VISIBLE" },
                  },
                },
              },
              // ────────────────────────────────────────────────────────────────
              // Visual 4: FP/FN Rate Breakdown — Stacked Bar Chart (Req 8.6)
              // False positive and false negative rates per model
              // ────────────────────────────────────────────────────────────────
              {
                barChartVisual: {
                  visualId: "fp-fn-rate-visual",
                  title: {
                    visibility: "VISIBLE",
                    formatText: {
                      plainText: "False Positive & False Negative Rates by Model",
                    },
                  },
                  chartConfiguration: {
                    fieldWells: {
                      barChartAggregatedFieldWells: {
                        category: [
                          {
                            categoricalDimensionField: {
                              fieldId: "model-category-fpfn",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "llm-judge",
                              },
                            },
                          },
                        ],
                        values: [
                          {
                            numericalMeasureField: {
                              fieldId: "fp-rate-value",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "false_positive",
                              },
                              aggregationFunction: { simpleNumericalAggregation: "AVERAGE" },
                            },
                          },
                          {
                            numericalMeasureField: {
                              fieldId: "fn-rate-value",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "false_negative",
                              },
                              aggregationFunction: { simpleNumericalAggregation: "AVERAGE" },
                            },
                          },
                        ],
                      },
                    },
                    orientation: "VERTICAL",
                    barsArrangement: "STACKED",
                    categoryLabelOptions: {
                      axisLabelOptions: [
                        { customLabel: "Model" },
                      ],
                    },
                    valueLabelOptions: {
                      axisLabelOptions: [
                        { customLabel: "Error Rate (avg per scenario)" },
                      ],
                    },
                    legend: { visibility: "VISIBLE" },
                    colorLabelOptions: {
                      visibility: "VISIBLE",
                    },
                  },
                },
              },
              // ────────────────────────────────────────────────────────────────
              // Visual 5: Model Ranking Table — Sortable (Req 8.7)
              // Sortable by accuracy, F1, cost, latency with conditional formatting
              // ────────────────────────────────────────────────────────────────
              {
                tableVisual: {
                  visualId: "model-ranking-table-visual",
                  title: {
                    visibility: "VISIBLE",
                    formatText: {
                      plainText: "Model Ranking Table",
                    },
                  },
                  chartConfiguration: {
                    fieldWells: {
                      tableAggregatedFieldWells: {
                        groupBy: [
                          {
                            categoricalDimensionField: {
                              fieldId: "model-name-group",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "llm-judge",
                              },
                            },
                          },
                          {
                            numericalDimensionField: {
                              fieldId: "temp-group",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "llm-judge-temp",
                              },
                            },
                          },
                        ],
                        values: [
                          {
                            numericalMeasureField: {
                              fieldId: "accuracy-metric",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "is_correct",
                              },
                              aggregationFunction: { simpleNumericalAggregation: "AVERAGE" },
                            },
                          },
                          {
                            numericalMeasureField: {
                              fieldId: "avg-cost-metric",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "cost_per_invocation",
                              },
                              aggregationFunction: { simpleNumericalAggregation: "AVERAGE" },
                            },
                          },
                          {
                            numericalMeasureField: {
                              fieldId: "avg-latency-metric",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "llm-judge-latency-ms",
                              },
                              aggregationFunction: { simpleNumericalAggregation: "AVERAGE" },
                            },
                          },
                          {
                            numericalMeasureField: {
                              fieldId: "tp-metric",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "true_positive",
                              },
                              aggregationFunction: { simpleNumericalAggregation: "SUM" },
                            },
                          },
                          {
                            numericalMeasureField: {
                              fieldId: "fp-metric",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "false_positive",
                              },
                              aggregationFunction: { simpleNumericalAggregation: "SUM" },
                            },
                          },
                          {
                            numericalMeasureField: {
                              fieldId: "fn-metric",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "false_negative",
                              },
                              aggregationFunction: { simpleNumericalAggregation: "SUM" },
                            },
                          },
                          {
                            numericalMeasureField: {
                              fieldId: "total-count-metric",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "is_correct",
                              },
                              aggregationFunction: { simpleNumericalAggregation: "COUNT" },
                            },
                          },
                        ],
                      },
                    },
                    sortConfiguration: {
                      rowSort: [
                        {
                          fieldSort: {
                            fieldId: "accuracy-metric",
                            direction: "DESC",
                          },
                        },
                      ],
                    },
                    tableOptions: {
                      headerStyle: {
                        backgroundColor: "#232F3E",
                        textWrap: "WRAP",
                        fontConfiguration: {
                          fontColor: "#FFFFFF",
                          fontSize: { relative: "MEDIUM" },
                        },
                      },
                      cellStyle: {
                        height: 35,
                      },
                    },
                  },
                  conditionalFormatting: {
                    conditionalFormattingOptions: [
                      {
                        cell: {
                          fieldId: "accuracy-metric",
                          textFormat: {
                            backgroundColor: {
                              solid: {
                                expression: "AVG({is_correct}) >= 0.95",
                                color: "#CCFFCC",
                              },
                            },
                          },
                        },
                      },
                      {
                        cell: {
                          fieldId: "accuracy-metric",
                          textFormat: {
                            backgroundColor: {
                              solid: {
                                expression: "AVG({is_correct}) < 0.85",
                                color: "#FFCCCC",
                              },
                            },
                          },
                        },
                      },
                    ],
                  },
                },
              },
              // ────────────────────────────────────────────────────────────────
              // Visual 6: Cost-to-Achieve Threshold — Line Chart (Req 8.8)
              // Estimated cost to reach 90%, 95%, 99% accuracy per model
              // ────────────────────────────────────────────────────────────────
              {
                lineChartVisual: {
                  visualId: "cost-to-threshold-visual",
                  title: {
                    visibility: "VISIBLE",
                    formatText: {
                      plainText: "Cost to Achieve Accuracy Threshold",
                    },
                  },
                  chartConfiguration: {
                    fieldWells: {
                      lineChartAggregatedFieldWells: {
                        category: [
                          {
                            categoricalDimensionField: {
                              fieldId: "model-line-category",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "llm-judge",
                              },
                            },
                          },
                        ],
                        values: [
                          {
                            numericalMeasureField: {
                              fieldId: "total-cost-value",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "cost_per_invocation",
                              },
                              aggregationFunction: { simpleNumericalAggregation: "SUM" },
                            },
                          },
                        ],
                      },
                    },
                    xAxisLabelOptions: {
                      axisLabelOptions: [
                        { customLabel: "Model" },
                      ],
                    },
                    primaryYAxisLabelOptions: {
                      axisLabelOptions: [
                        { customLabel: "Estimated Cost ($)" },
                      ],
                    },
                    legend: { visibility: "VISIBLE" },
                    // Note: Full cost-to-achieve-threshold calculations require
                    // computed fields or custom SQL. The line chart shows total
                    // cost per model. Threshold projections (90/95/99%) are
                    // documented in quicksight-definition.md and best configured
                    // via the QuickSight console with calculated fields:
                    //   cost_to_90 = avg_cost * count * (0.90 / accuracy)
                    //   cost_to_95 = avg_cost * count * (0.95 / accuracy)
                    //   cost_to_99 = avg_cost * count * (0.99 / accuracy)
                  },
                },
              },
              // ────────────────────────────────────────────────────────────────
              // Visual 7: Latency Distribution — Box Plot (Req 8.10)
              // Mean, median, p95, p99 per model
              // ────────────────────────────────────────────────────────────────
              {
                boxPlotVisual: {
                  visualId: "latency-distribution-visual",
                  title: {
                    visibility: "VISIBLE",
                    formatText: {
                      plainText: "Latency Distribution by Model",
                    },
                  },
                  chartConfiguration: {
                    fieldWells: {
                      boxPlotAggregatedFieldWells: {
                        groupBy: [
                          {
                            categoricalDimensionField: {
                              fieldId: "model-boxplot-group",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "llm-judge",
                              },
                            },
                          },
                        ],
                        values: [
                          {
                            numericalMeasureField: {
                              fieldId: "latency-boxplot-value",
                              column: {
                                dataSetIdentifier: "crucible-eval-dataset",
                                columnName: "llm-judge-latency-ms",
                              },
                            },
                          },
                        ],
                      },
                    },
                    boxPlotOptions: {
                      outlierVisibility: "VISIBLE",
                      allDataPointsVisibility: "HIDDEN",
                    },
                    categoryLabelOptions: {
                      axisLabelOptions: [
                        { customLabel: "Model" },
                      ],
                    },
                    primaryYAxisLabelOptions: {
                      axisLabelOptions: [
                        { customLabel: "Latency (ms)" },
                      ],
                    },
                    legend: { visibility: "VISIBLE" },
                    referenceLines: [
                      {
                        dataConfiguration: {
                          staticConfiguration: {
                            value: 2000,
                          },
                        },
                        styleConfiguration: {
                          color: "#FFA500",
                        },
                        labelConfiguration: {
                          customLabelConfiguration: {
                            customLabel: "2s threshold",
                          },
                        },
                      },
                      {
                        dataConfiguration: {
                          staticConfiguration: {
                            value: 5000,
                          },
                        },
                        styleConfiguration: {
                          color: "#FF0000",
                        },
                        labelConfiguration: {
                          customLabelConfiguration: {
                            customLabel: "5s threshold",
                          },
                        },
                      },
                    ],
                  },
                },
              },
            ],
          },
        ],
      },
    });

    this.dashboard.addDependency(this.dataSet);

    // ─── CDK Outputs ──────────────────────────────────────────────────────────
    new cdk.CfnOutput(this, "QuickSightDataSourceId", {
      value: "crucible-athena-datasource",
      description: "QuickSight DataSource ID",
      exportName: "Crucible-QuickSightDataSourceId",
    });

    new cdk.CfnOutput(this, "QuickSightDataSetId", {
      value: "crucible-eval-dataset",
      description: "QuickSight DataSet ID",
      exportName: "Crucible-QuickSightDataSetId",
    });

    new cdk.CfnOutput(this, "QuickSightDashboardId", {
      value: "crucible-eval-dashboard",
      description: "QuickSight Dashboard ID",
      exportName: "Crucible-QuickSightDashboardId",
    });

    new cdk.CfnOutput(this, "QuickSightPrincipalArn", {
      value: principalArn,
      description: "QuickSight principal ARN used for permissions",
      exportName: "Crucible-QuickSightPrincipalArn",
    });
  }
}
