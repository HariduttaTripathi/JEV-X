
import { compile } from "../compile.js";
import { lowerToJIR } from "../jir/lower.js";
import { executeJIR } from "../jir/interpreter.js";
import { benchmarkJIR } from "../benchmark/benchmark.js";
import { createOptimizationReport } from "../diagnostics/report.js";
import {
  createOptimizationStatistics,
  type OptimizationStatistics,
} from "../diagnostics/statistics.js";
import type { JIRProgram } from "../jir/instruction.js";
import { optimizeInstructionsWithTrace } from "./constantRules.js";
import { eliminateDeadCodeWithTrace } from "./deadCode.js";
import { evaluateAcceptance } from "./acceptance.js";

export interface OptimizationResult {
  original: JIRProgram;
  optimized: JIRProgram;
  accepted: boolean;
  reason: string;
  statistics: OptimizationStatistics;
}

export function optimizeSource(source: string): OptimizationResult {
  const ast = compile(source);
  const original = lowerToJIR(ast);

  const constantResult = optimizeInstructionsWithTrace(
    original.instructions,
  );

  const constantOptimized: JIRProgram = {
    instructions: constantResult.instructions,
  };

  const deadCodeResult = eliminateDeadCodeWithTrace(
    constantOptimized,
  );

  const candidate = deadCodeResult.program;
  const acceptance = evaluateAcceptance(original, candidate);

  const optimized = acceptance.accepted ? candidate : original;

  const originalExecution = executeJIR(original);
  const optimizedExecution = executeJIR(optimized);

  // Only report transformations applied to the final accepted program.
  const appliedRules = acceptance.accepted
    ? [
        ...new Set([
          ...constantResult.appliedRules,
          ...deadCodeResult.appliedRules,
        ]),
      ]
    : [];

  const statistics = createOptimizationStatistics({
    original,
    optimized,
    originalExecution,
    optimizedExecution,
    accepted: acceptance.accepted,
    reason: acceptance.reason,
    appliedRules,
  });

  return {
    original,
    optimized,
    accepted: acceptance.accepted,
    reason: acceptance.reason,
    statistics,
  };
}

export function optimizeSourceWithReport(source: string) {
  const result = optimizeSource(source);

  const originalExecution = executeJIR(result.original);
  const optimizedExecution = executeJIR(result.optimized);
  const benchmark = benchmarkJIR(result.optimized);

  const report = createOptimizationReport(
    result.original,
    result.optimized,
    result.accepted,
    result.reason,
    originalExecution,
    optimizedExecution,
    benchmark,
  );

  return {
    ...result,
    report,
  };
}





