import { performance } from "node:perf_hooks";
import type { JIRProgram } from "../jir/instruction.js";
import { executeJIR } from "../jir/interpreter.js";

const DEFAULT_ITERATIONS = 10_000;
const DEFAULT_SAMPLES = 7;
const DEFAULT_WARMUP_ITERATIONS = 100;
const MAX_ITERATIONS = 10_000_000;
const MAX_SAMPLES = 100;
const MAX_WARMUP_ITERATIONS = 1_000_000;
const MAX_TOTAL_EXECUTIONS = 10_000_000;

export interface BenchmarkOptions {
  iterations?: number;
  samples?: number;
  warmupIterations?: number;
}

export interface BenchmarkResult {
  executionTimeMs: number;
  meanExecutionTimeMs: number;
  standardDeviationMs: number;
  minExecutionTimeMs: number;
  maxExecutionTimeMs: number;
  sampleTimesMs: number[];
  throughputPerSecond: number | null;
  instructionCount: number;
  returned: boolean;
  result: number | undefined;
  iterations: number;
  samples: number;
}

export interface BenchmarkComparison {
  baseline: BenchmarkResult;
  candidate: BenchmarkResult;
  speedupRatio: number | null;
  improvementPercentage: number | null;
  beneficial: boolean;
  methodology: string;
}

interface NormalizedOptions {
  iterations: number;
  samples: number;
  warmupIterations: number;
}

interface ExecutionSummary {
  returned: boolean;
  value: number | undefined;
}

function normalizeOptions(
  iterationsOrOptions: number | BenchmarkOptions,
): NormalizedOptions {
  const options =
    typeof iterationsOrOptions === "number"
      ? { iterations: iterationsOrOptions }
      : iterationsOrOptions;
  const iterations = options.iterations ?? DEFAULT_ITERATIONS;
  const samples = options.samples ?? DEFAULT_SAMPLES;
  const warmupIterations =
    options.warmupIterations ?? DEFAULT_WARMUP_ITERATIONS;

  if (!Number.isInteger(iterations) || iterations < 1) {
    throw new Error("Iterations must be a positive integer.");
  }
  if (iterations > MAX_ITERATIONS) {
    throw new Error(`Iterations cannot exceed ${MAX_ITERATIONS}.`);
  }
  if (!Number.isInteger(samples) || samples < 1) {
    throw new Error("Samples must be a positive integer.");
  }
  if (samples > MAX_SAMPLES) {
    throw new Error(`Samples cannot exceed ${MAX_SAMPLES}.`);
  }
  if (iterations * samples > MAX_TOTAL_EXECUTIONS) {
    throw new Error(
      `Total measured executions cannot exceed ${MAX_TOTAL_EXECUTIONS}.`,
    );
  }
  if (
    !Number.isInteger(warmupIterations) ||
    warmupIterations < 0 ||
    warmupIterations > MAX_WARMUP_ITERATIONS
  ) {
    throw new Error(
      `Warmup iterations must be an integer between 0 and ${MAX_WARMUP_ITERATIONS}.`,
    );
  }

  return { iterations, samples, warmupIterations };
}

function executeRepeatedly(
  program: JIRProgram,
  iterations: number,
): ExecutionSummary {
  let returned = false;
  let value: number | undefined;
  for (let iteration = 0; iteration < iterations; iteration++) {
    const execution = executeJIR(program);
    returned = execution.returned;
    value = execution.value;
  }
  return { returned, value };
}

function measureBatch(
  program: JIRProgram,
  iterations: number,
): { elapsedMs: number; result: ExecutionSummary } {
  const start = performance.now();
  const result = executeRepeatedly(program, iterations);
  return { elapsedMs: performance.now() - start, result };
}

function median(values: number[]): number {
  const ordered = [...values].sort((left, right) => left - right);
  const middle = Math.floor(ordered.length / 2);
  const lower = ordered[middle - 1];
  const upper = ordered[middle];

  if (ordered.length % 2 === 1) {
    return upper ?? 0;
  }
  return ((lower ?? 0) + (upper ?? 0)) / 2;
}

function summarizeBenchmark(
  program: JIRProgram,
  options: NormalizedOptions,
  sampleTimesMs: number[],
  result: ExecutionSummary,
): BenchmarkResult {
  const meanExecutionTimeMs =
    sampleTimesMs.reduce((sum, duration) => sum + duration, 0) /
    sampleTimesMs.length;
  const variance =
    sampleTimesMs.reduce(
      (sum, duration) => sum + (duration - meanExecutionTimeMs) ** 2,
      0,
    ) / sampleTimesMs.length;
  const executionTimeMs = median(sampleTimesMs);

  return {
    executionTimeMs,
    meanExecutionTimeMs,
    standardDeviationMs: Math.sqrt(variance),
    minExecutionTimeMs: Math.min(...sampleTimesMs),
    maxExecutionTimeMs: Math.max(...sampleTimesMs),
    sampleTimesMs: [...sampleTimesMs],
    throughputPerSecond:
      executionTimeMs > 0
        ? (options.iterations * 1000) / executionTimeMs
        : null,
    instructionCount: program.instructions.length,
    returned: result.returned,
    result: result.value,
    iterations: options.iterations,
    samples: options.samples,
  };
}

function warmup(program: JIRProgram, iterations: number): void {
  if (iterations > 0) {
    executeRepeatedly(program, iterations);
  }
}

function assertSameResult(
  expected: ExecutionSummary | undefined,
  actual: ExecutionSummary,
): void {
  if (
    expected &&
    (expected.returned !== actual.returned ||
      !Object.is(expected.value, actual.value))
  ) {
    throw new Error("JIR execution produced inconsistent benchmark results.");
  }
}

export function benchmarkJIR(
  program: JIRProgram,
  iterationsOrOptions: number | BenchmarkOptions = DEFAULT_ITERATIONS,
): BenchmarkResult {
  const options = normalizeOptions(iterationsOrOptions);
  warmup(program, options.warmupIterations);

  const sampleTimesMs: number[] = [];
  let result: ExecutionSummary | undefined;
  for (let sample = 0; sample < options.samples; sample++) {
    const measurement = measureBatch(program, options.iterations);
    sampleTimesMs.push(measurement.elapsedMs);
    assertSameResult(result, measurement.result);
    result = measurement.result;
  }

  return summarizeBenchmark(
    program,
    options,
    sampleTimesMs,
    result ?? { returned: false, value: undefined },
  );
}

export function benchmarkJIRComparison(
  baselineProgram: JIRProgram,
  candidateProgram: JIRProgram,
  optionsValue: BenchmarkOptions = {},
): BenchmarkComparison {
  const options = normalizeOptions(optionsValue);
  warmup(baselineProgram, options.warmupIterations);
  warmup(candidateProgram, options.warmupIterations);

  const baselineTimes: number[] = [];
  const candidateTimes: number[] = [];
  let baselineResult: ExecutionSummary | undefined;
  let candidateResult: ExecutionSummary | undefined;

  for (let sample = 0; sample < options.samples; sample++) {
    const measureBaselineFirst = sample % 2 === 0;
    const first = measureBatch(
      measureBaselineFirst ? baselineProgram : candidateProgram,
      options.iterations,
    );
    const second = measureBatch(
      measureBaselineFirst ? candidateProgram : baselineProgram,
      options.iterations,
    );
    const baseline = measureBaselineFirst ? first : second;
    const candidate = measureBaselineFirst ? second : first;

    baselineTimes.push(baseline.elapsedMs);
    candidateTimes.push(candidate.elapsedMs);
    assertSameResult(baselineResult, baseline.result);
    assertSameResult(candidateResult, candidate.result);
    baselineResult = baseline.result;
    candidateResult = candidate.result;
  }

  if (
    baselineResult?.returned !== candidateResult?.returned ||
    !Object.is(baselineResult?.value, candidateResult?.value)
  ) {
    throw new Error("Cannot compare benchmark programs with different results.");
  }
  const baseline = summarizeBenchmark(
    baselineProgram,
    options,
    baselineTimes,
    baselineResult ?? { returned: false, value: undefined },
  );
  const candidate = summarizeBenchmark(
    candidateProgram,
    options,
    candidateTimes,
    candidateResult ?? { returned: false, value: undefined },
  );
  const speedupRatio =
    baseline.executionTimeMs > 0 && candidate.executionTimeMs > 0
      ? baseline.executionTimeMs / candidate.executionTimeMs
      : null;
  const improvementPercentage =
    baseline.executionTimeMs > 0
      ? ((baseline.executionTimeMs - candidate.executionTimeMs) /
          baseline.executionTimeMs) *
        100
      : null;

  return {
    baseline,
    candidate,
    speedupRatio,
    improvementPercentage,
    beneficial: candidate.executionTimeMs < baseline.executionTimeMs,
    methodology:
      "Alternating paired JIR interpreter batches; reported durations are medians.",
  };
}
