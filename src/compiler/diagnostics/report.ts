
import type { JIRProgram } from "../jir/instruction.js";
import type {
  BenchmarkComparison,
  BenchmarkResult,
} from "../benchmark/benchmark.js";
import type { ExecutionResult } from "../jir/interpreter.js";
import type { OptimizationStatistics } from "./statistics.js";

export interface OptimizationReport {
  accepted: boolean;
  reason: string;

  originalInstructionCount: number;
  optimizedInstructionCount: number;
  instructionsSaved: number;
  reductionPercentage: number;

  executionResultsMatch: boolean;
  appliedRules: string[];

  originalExecution: ExecutionResult;
  optimizedExecution: ExecutionResult;

  benchmark: BenchmarkResult;
  benchmarkComparison?: BenchmarkComparison;
}

export function createOptimizationReport(
  original: JIRProgram,
  optimized: JIRProgram,
  accepted: boolean,
  reason: string,
  originalExecution: ExecutionResult,
  optimizedExecution: ExecutionResult,
  benchmark: BenchmarkResult,
  statistics: OptimizationStatistics,
  benchmarkComparison?: BenchmarkComparison,
): OptimizationReport {
  return {
    accepted,
    reason,

    originalInstructionCount: original.instructions.length,
    optimizedInstructionCount: optimized.instructions.length,
    instructionsSaved:
      original.instructions.length - optimized.instructions.length,
    reductionPercentage: statistics.reductionPercentage,

    executionResultsMatch: statistics.executionResultsMatch,
    appliedRules: [...statistics.appliedRules],

    originalExecution,
    optimizedExecution,
    benchmark,
    benchmarkComparison,
  };
}

export function formatOptimizationReport(
  report: OptimizationReport,
): string {
  const status = report.accepted ? "ACCEPTED" : "REJECTED";

  return [
    "========== JEV-X OPTIMIZATION REPORT ==========",
    "",
    `Status: ${status}`,
    `Reason: ${report.reason}`,
    "",
    "Instruction Analysis",
    `Original instructions: ${report.originalInstructionCount}`,
    `Optimized instructions: ${report.optimizedInstructionCount}`,
    `Instructions saved: ${report.instructionsSaved}`,
    `Instruction reduction: ${report.reductionPercentage}%`,
    "",
    "Verification",
    `Execution results match: ${report.executionResultsMatch}`,
    `Applied rules: ${
      report.appliedRules.length > 0
        ? report.appliedRules.join(", ")
        : "None"
    }`,
    "",
    "Execution Results",
    `Original returned: ${report.originalExecution.returned}`,
    `Original result: ${report.originalExecution.value ?? "No return value"}`,
    `Optimized returned: ${report.optimizedExecution.returned}`,
    `Optimized result: ${report.optimizedExecution.value ?? "No return value"}`,
    "",
    "Benchmark",
    `Samples: ${report.benchmark.samples}`,
    `Iterations: ${report.benchmark.iterations}`,
    `Median execution time: ${report.benchmark.executionTimeMs.toFixed(4)} ms`,
    `Mean execution time: ${report.benchmark.meanExecutionTimeMs.toFixed(4)} ms`,
    `Execution-time standard deviation: ${report.benchmark.standardDeviationMs.toFixed(4)} ms`,
    `Benchmark result: ${report.benchmark.result ?? "No return value"}`,
    ...(report.benchmarkComparison
      ? [
          "",
          "Baseline Comparison",
          `Baseline median: ${report.benchmarkComparison.baseline.executionTimeMs.toFixed(4)} ms`,
          `Candidate median: ${report.benchmarkComparison.candidate.executionTimeMs.toFixed(4)} ms`,
          `Improvement: ${
            report.benchmarkComparison.improvementPercentage === null
              ? "Unavailable"
              : `${report.benchmarkComparison.improvementPercentage.toFixed(2)}%`
          }`,
          `Runtime benefit: ${report.benchmarkComparison.beneficial}`,
          `Methodology: ${report.benchmarkComparison.methodology}`,
        ]
      : []),
    "",
    "Note: Benchmark time measures JIR interpreter execution,",
    "not native machine-code performance.",
    "",
    "===============================================",
  ].join("\n");
}
