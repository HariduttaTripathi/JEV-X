
import { compile } from "../compile.js";
import { lowerToJIR } from "../jir/lower.js";
import { executeJIR } from "../jir/interpreter.js";
import {
  benchmarkJIRComparison,
} from "../benchmark/benchmark.js";
import { createOptimizationReport } from "../diagnostics/report.js";
import {
  createOptimizationStatistics,
  type OptimizationStatistics,
} from "../diagnostics/statistics.js";
import type { JIRProgram } from "../jir/instruction.js";
import { evaluateAcceptance } from "./acceptance.js";
import { OptimizationPassManager } from "./passManager.js";

export interface OptimizationResult {
  original: JIRProgram;
  optimized: JIRProgram;
  accepted: boolean;
  reason: string;
  appliedPasses: string[];
  statistics: OptimizationStatistics;
}

export function optimizeSource(source: string): OptimizationResult {
  const ast = compile(source);
  const original = lowerToJIR(ast);
  const passResult = new OptimizationPassManager().run(original);
  const candidate = passResult.program;

  // Step 3: Check whether the optimized candidate can be accepted.
  const acceptance = evaluateAcceptance(original, candidate);
  const finalAcceptance = acceptance;

  // Keep the original program if the candidate is rejected.
  const optimized = finalAcceptance.accepted ? candidate : original;

  // Step 4: Execute both versions to compare their results.
  const originalExecution = executeJIR(original);
  const optimizedExecution = executeJIR(optimized);

  const appliedRules = finalAcceptance.accepted
    ? passResult.appliedRules
    : [];
  const appliedPasses = finalAcceptance.accepted
    ? passResult.appliedPasses
    : [];

  // Step 5: Calculate statistics for the final selected program.
  const statistics = createOptimizationStatistics({
    original,
    optimized,
    originalExecution,
    optimizedExecution,
    accepted: finalAcceptance.accepted,
    reason: finalAcceptance.reason,
    appliedRules,
  });

  return {
    original,
    optimized,
    accepted: acceptance.accepted,
    reason: acceptance.reason,
    appliedPasses,
    statistics,
  };
}

export function optimizeSourceWithReport(source: string) {
  const result = optimizeSource(source);

  const originalExecution = executeJIR(result.original);
  const optimizedExecution = executeJIR(result.optimized);

  const benchmarkComparison = benchmarkJIRComparison(
    result.original,
    result.optimized,
  );
  const benchmark = benchmarkComparison.candidate;

  // Include the statistics already calculated by the pipeline.
  const report = createOptimizationReport(
    result.original,
    result.optimized,
    result.accepted,
    result.reason,
    originalExecution,
    optimizedExecution,
    benchmark,
    result.statistics,
    benchmarkComparison,
  );

  return {
    ...result,
    report,
  };
}



