
import { performance } from "node:perf_hooks";
import type { JIRProgram } from "../jir/instruction.js";
import { executeJIR } from "../jir/interpreter.js";

export interface BenchmarkResult {
  executionTimeMs: number;
  instructionCount: number;
  result: number | undefined;
  iterations: number;
}

export function benchmarkJIR(
  program: JIRProgram,
  iterations = 10_000,
): BenchmarkResult {
  if (!Number.isInteger(iterations) || iterations < 1) {
    throw new Error("Iterations must be a positive integer.");
  }

  // Warm up the execution engine.
  for (let i = 0; i < 100; i++) {
    executeJIR(program);
  }

  const start = performance.now();

  let result: number | undefined;

  for (let i = 0; i < iterations; i++) {
    const execution = executeJIR(program);
    result = execution.value;
  }

  const end = performance.now();

  return {
    executionTimeMs: end - start,
    instructionCount: program.instructions.length,
    result,
    iterations,
  };
}
