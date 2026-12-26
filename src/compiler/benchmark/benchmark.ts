import { performance } from "node:perf_hooks";
import type { JIRProgram } from "../jir/instruction.js";
import { executeJIR } from "../jir/interpreter.js";
import { generateJavaScript } from "../backend/javascript.js";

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
  candidateWins: number;
  candidateWinRate: number;
  meetsAcceptanceCriteria: boolean;
  acceptanceReason: string;
  methodology: string;
  coefficientOfVariation: number;
  outlierCount: number;
}

export function evaluateBenchmarkAcceptance(
  comparison: BenchmarkComparison,
): { accepted: boolean; reason: string } {
  if (!comparison.meetsAcceptanceCriteria) {
    return {
      accepted: false,
      reason: `Benchmark policy rejected candidate: ${comparison.acceptanceReason}`,
    };
  }
  return {
    accepted: true,
    reason: "Candidate met the 5% median, 7-sample, and 80% paired-win benchmark policy.",
  };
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

function coefficientOfVariation(values: number[]): number {
  if (values.length === 0) return 0;
  const mean =
    values.reduce((sum, value) => sum + value, 0) / values.length;
  if (mean === 0) return 0;
  const variance =
    values.reduce((sum, value) => sum + (value - mean) ** 2, 0) /
    values.length;
  return Math.sqrt(variance) / mean;
}

function countOutliers(values: number[]): number {
  if (values.length < 4) return 0;
  const ordered = [...values].sort((left, right) => left - right);
  const quartile = (start: number, end: number): number => {
    const subset = ordered.slice(start, end);
    return median(subset);
  };
  const middle = Math.floor(ordered.length / 2);
  const q1 = quartile(0, middle);
  const q3 =
    ordered.length % 2 === 0
      ? quartile(middle, ordered.length)
      : quartile(middle + 1, ordered.length);
  const span = 1.5 * (q3 - q1);
  return ordered.filter(
    (value) => value < q1 - span || value > q3 + span,
  ).length;
}

export interface BenchmarkWorkloadResult {
  name: "straight-line" | "branch" | "loop";
  baseline: BenchmarkResult;
  candidate: BenchmarkResult;
  meetsAcceptanceCriteria: boolean;
  acceptanceReason: string;
}

export function benchmarkJIRWorkloads(
  workloads: ReadonlyArray<{
    name: BenchmarkWorkloadResult["name"];
    baseline: JIRProgram;
    candidate: JIRProgram;
  }>,
  options: BenchmarkOptions = {},
): BenchmarkWorkloadResult[] {
  return workloads.map((workload) => {
    const comparison = benchmarkJIRComparison(
      workload.baseline,
      workload.candidate,
      options,
    );
    const decision = evaluateBenchmarkAcceptance(comparison);
    return {
      name: workload.name,
      baseline: comparison.baseline,
      candidate: comparison.candidate,
      meetsAcceptanceCriteria: decision.accepted,
      acceptanceReason: decision.reason,
    };
  });
}

export interface JavaScriptBenchmarkComparison {
  baselineMs: number;
  candidateMs: number;
  medianImprovementPercentage: number | null;
  candidateWins: number;
  candidateWinRate: number;
  baselineCodeSizeBytes: number;
  candidateCodeSizeBytes: number;
  meetsAcceptanceCriteria: boolean;
  acceptanceReason: string;
  methodology: string;
  coefficientOfVariation: number;
  outlierCount: number;
}

export function benchmarkJavaScriptComparison(
  baselineProgram: JIRProgram,
  candidateProgram: JIRProgram,
  optionsValue: BenchmarkOptions = {},
): JavaScriptBenchmarkComparison {
  const options = normalizeOptions(optionsValue);
  const baselineSource = generateJavaScript(baselineProgram);
  const candidateSource = generateJavaScript(candidateProgram);
  const baselineRunner = new Function(`return (${baselineSource});`) as () => unknown;
  const candidateRunner = new Function(`return (${candidateSource});`) as () => unknown;

  const measure = (runner: () => unknown): number => {
    const start = performance.now();
    for (let index = 0; index < options.iterations; index++) {
      runner();
    }
    return performance.now() - start;
  };

  for (let index = 0; index < options.warmupIterations; index++) {
    void baselineRunner();
    void candidateRunner();
  }

  const baselineTimes: number[] = [];
  const candidateTimes: number[] = [];
  for (let sample = 0; sample < options.samples; sample++) {
    if (sample % 2 === 0) {
      baselineTimes.push(measure(baselineRunner));
      candidateTimes.push(measure(candidateRunner));
    } else {
      candidateTimes.push(measure(candidateRunner));
      baselineTimes.push(measure(baselineRunner));
    }
  }

  const baselineMs = median(baselineTimes);
  const candidateMs = median(candidateTimes);
  const candidateWins = baselineTimes.reduce(
    (wins, baselineTime, index) =>
      wins +
      ((candidateTimes[index] ?? Number.POSITIVE_INFINITY) < baselineTime ? 1 : 0),
    0,
  );
  const candidateWinRate = candidateWins / options.samples;
  const medianImprovementPercentage =
    baselineMs > 0
      ? ((baselineMs - candidateMs) / baselineMs) * 100
      : null;
  const meetsAcceptance =
    options.samples >= 7 &&
    (medianImprovementPercentage ?? 0) >= 5 &&
    candidateWinRate >= 0.8 &&
    (
      coefficientOfVariation(baselineTimes) +
      coefficientOfVariation(candidateTimes)
    ) / 2 <= 0.5 &&
    countOutliers(baselineTimes) + countOutliers(candidateTimes) <= 5;

  const reasons: string[] = [];
  if (options.samples < 7) reasons.push("requires at least 7 paired samples");
  if ((medianImprovementPercentage ?? 0) < 5) {
    reasons.push("median improvement is below 5%");
  }
  if (candidateWinRate < 0.8) reasons.push("candidate wins are below 80%");
  if (
    (
      coefficientOfVariation(baselineTimes) +
      coefficientOfVariation(candidateTimes)
    ) / 2 > 0.5
  ) reasons.push("coefficient of variation is above 50%");
  if (countOutliers(baselineTimes) + countOutliers(candidateTimes) > 5) {
    reasons.push("too many timing outliers");
  }

  return {
    baselineMs,
    candidateMs,
    medianImprovementPercentage,
    candidateWins,
    candidateWinRate,
    baselineCodeSizeBytes: Buffer.byteLength(baselineSource, "utf8"),
    candidateCodeSizeBytes: Buffer.byteLength(candidateSource, "utf8"),
    meetsAcceptanceCriteria: meetsAcceptance,
    acceptanceReason: meetsAcceptance
      ? "Paired JavaScript measurements meet the benchmark quality policy."
      : `${reasons.join("; ")}.`,
    methodology:
      "Alternating paired generated-JavaScript batches; warmup is isolated and durations are medians.",
    coefficientOfVariation: (
      coefficientOfVariation(baselineTimes) +
      coefficientOfVariation(candidateTimes)
    ) / 2,
    outlierCount:
      countOutliers(baselineTimes) + countOutliers(candidateTimes),
  };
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
  const candidateWins = baselineTimes.reduce(
    (wins, baselineTime, index) =>
      wins + ((candidateTimes[index] ?? Number.POSITIVE_INFINITY) < baselineTime ? 1 : 0),
    0,
  );
  const candidateWinRate =
    options.samples > 0 ? candidateWins / options.samples : 0;
  const medianImprovement =
    improvementPercentage ?? 0;
  const meetsSampleRequirement = options.samples >= 7;
  const meetsImprovementRequirement =
    medianImprovement >= 5;
  const meetsWinRateRequirement =
    candidateWinRate >= 0.8;
  const combinedCoefficientOfVariation = (
    coefficientOfVariation(baselineTimes) +
    coefficientOfVariation(candidateTimes)
  ) / 2;
  const totalOutliers =
    countOutliers(baselineTimes) + countOutliers(candidateTimes);
  const meetsVarianceRequirement =
    combinedCoefficientOfVariation <= 0.5;
  const meetsOutlierRequirement = totalOutliers <= 5;
  const meetsAcceptanceCriteria =
    meetsSampleRequirement &&
    meetsImprovementRequirement &&
    meetsWinRateRequirement &&
    meetsVarianceRequirement &&
    meetsOutlierRequirement;
  const acceptanceReasons: string[] = [];
  if (!meetsSampleRequirement) {
    acceptanceReasons.push("requires at least 7 paired samples");
  }
  if (!meetsImprovementRequirement) {
    acceptanceReasons.push("median improvement is below 5%");
  }
  if (!meetsWinRateRequirement) {
    acceptanceReasons.push("candidate wins are below 80%");
  }
  if (!meetsVarianceRequirement) {
    acceptanceReasons.push("coefficient of variation is above 50%");
  }
  if (!meetsOutlierRequirement) {
    acceptanceReasons.push("too many timing outliers");
  }

  return {
    baseline,
    candidate,
    speedupRatio,
    improvementPercentage,
    beneficial: candidate.executionTimeMs < baseline.executionTimeMs,
    candidateWins,
    candidateWinRate,
    meetsAcceptanceCriteria,
    acceptanceReason: meetsAcceptanceCriteria
      ? "Paired measurements meet the 5% median, 7-sample, 80% win-rate, variance, and outlier policy."
      : acceptanceReasons.join("; ") + ".",
    methodology:
      "Alternating paired JIR interpreter batches; reported durations are medians; acceptance requires 7 samples, 5% median improvement, 80% candidate wins, CV <=50%, and at most 5 outliers.",
    coefficientOfVariation: (
      coefficientOfVariation(baselineTimes) +
      coefficientOfVariation(candidateTimes)
    ) / 2,
    outlierCount:
      countOutliers(baselineTimes) + countOutliers(candidateTimes),
  };
}
