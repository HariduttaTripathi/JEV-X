
import type { JIRProgram } from "../jir/instruction.js";
import type { ExecutionResult } from "../jir/interpreter.js";

export interface OptimizationStatistics {
  originalInstructionCount: number;
  optimizedInstructionCount: number;
  instructionsRemoved: number;
  reductionPercentage: number;
  executionResultsMatch: boolean;
  accepted: boolean;
  reason: string;
  appliedRules: string[];
}

export interface OptimizationStatisticsInput {
  original: JIRProgram;
  optimized: JIRProgram;
  originalExecution: ExecutionResult;
  optimizedExecution: ExecutionResult;
  accepted: boolean;
  reason: string;
  appliedRules?: string[];
}

export function createOptimizationStatistics(
  input: OptimizationStatisticsInput,
): OptimizationStatistics {
  const originalInstructionCount = input.original.instructions.length;
  const optimizedInstructionCount = input.optimized.instructions.length;

  const instructionsRemoved =
    originalInstructionCount - optimizedInstructionCount;

  const reductionPercentage =
    originalInstructionCount === 0
      ? 0
      : (instructionsRemoved / originalInstructionCount) * 100;

  const executionResultsMatch =
    input.originalExecution.returned ===
      input.optimizedExecution.returned &&
    input.originalExecution.value === input.optimizedExecution.value;

  return {
    originalInstructionCount,
    optimizedInstructionCount,
    instructionsRemoved,
    reductionPercentage: Number(reductionPercentage.toFixed(2)),
    executionResultsMatch,
    accepted: input.accepted,
    reason: input.reason,
    appliedRules: [...(input.appliedRules ?? [])],
  };
}

export function formatOptimizationStatistics(
  statistics: OptimizationStatistics,
): string {
  return [
    "========== OPTIMIZATION STATISTICS ==========",
    `Original instructions: ${statistics.originalInstructionCount}`,
    `Optimized instructions: ${statistics.optimizedInstructionCount}`,
    `Instructions removed: ${statistics.instructionsRemoved}`,
    `Instruction reduction: ${statistics.reductionPercentage}%`,
    `Execution results match: ${statistics.executionResultsMatch}`,
    `Candidate accepted: ${statistics.accepted}`,
    `Reason: ${statistics.reason}`,
    `Applied rules: ${
      statistics.appliedRules.length > 0
        ? statistics.appliedRules.join(", ")
        : "Not tracked yet"
    }`,
    "=============================================",
  ].join("\n");
}
