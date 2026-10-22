
import type { JIRProgram } from "../jir/instruction.js";
import type { BenchmarkResult } from "../benchmark/benchmark.js";
import type { ExecutionResult } from "../jir/interpreter.js";

export interface OptimizationReport {
  accepted: boolean;
  reason: string;

  originalInstructionCount: number;
  optimizedInstructionCount: number;
  instructionsSaved: number;

  originalExecution: ExecutionResult;
  optimizedExecution: ExecutionResult;

  benchmark: BenchmarkResult;
}

export function createOptimizationReport(
  original: JIRProgram,
  optimized: JIRProgram,
  accepted: boolean,
  reason: string,
  originalExecution: ExecutionResult,
  optimizedExecution: ExecutionResult,
  benchmark: BenchmarkResult,
): OptimizationReport {
  return {
    accepted,
    reason,

    originalInstructionCount: original.instructions.length,
    optimizedInstructionCount: optimized.instructions.length,

    instructionsSaved:
      original.instructions.length - optimized.instructions.length,

    originalExecution,
    optimizedExecution,
    benchmark,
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
    "",
    "Execution Results",
    `Original returned: ${report.originalExecution.returned}`,
    `Original result: ${report.originalExecution.value ?? "No return value"}`,
    `Optimized returned: ${report.optimizedExecution.returned}`,
    `Optimized result: ${report.optimizedExecution.value ?? "No return value"}`,
    "",
    "Benchmark",
    `Iterations: ${report.benchmark.iterations}`,
    `Execution time: ${report.benchmark.executionTimeMs.toFixed(4)} ms`,
    `Benchmark result: ${report.benchmark.result ?? "No return value"}`,
    "",
    "Note: Benchmark time measures JIR interpreter execution,",
    "not native machine-code performance.",
    "",
    "===============================================",
  ].join("\n");
}
