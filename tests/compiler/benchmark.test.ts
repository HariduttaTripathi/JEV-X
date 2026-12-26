
import { describe, expect, it } from "vitest";
import { compile } from "../../src/compiler/compile.js";
import { lowerToJIR } from "../../src/compiler/jir/lower.js";
import {
  benchmarkJIR,
  benchmarkJIRComparison,
  benchmarkJavaScriptComparison,
  benchmarkJIRWorkloads,
} from "../../src/compiler/benchmark/benchmark.js";

describe("JEV-X benchmark engine", () => {
  it("measures JIR execution", () => {
    const ast = compile(
      "let x = 10 + 20; return x;",
    );
    const jir = lowerToJIR(ast);

    const result = benchmarkJIR(jir, 100);

    expect(result.executionTimeMs).toBeGreaterThanOrEqual(0);
    expect(result.instructionCount).toBe(3);
    expect(result.result).toBe(30);
    expect(result.iterations).toBe(100);
    expect(result.samples).toBe(7);
    expect(result.sampleTimesMs).toHaveLength(7);
    expect(result.executionTimeMs).toBeGreaterThanOrEqual(0);
    expect(result.standardDeviationMs).toBeGreaterThanOrEqual(0);
    expect(result.throughputPerSecond).not.toBeNull();
  });

  it("supports configurable warmup, sample count, and iteration count", () => {
    const jir = lowerToJIR(compile("return 10;"));

    const result = benchmarkJIR(jir, {
      iterations: 25,
      samples: 3,
      warmupIterations: 5,
    });

    expect(result.iterations).toBe(25);
    expect(result.samples).toBe(3);
    expect(result.sampleTimesMs).toHaveLength(3);
    expect(result.result).toBe(10);
  });

  it("compares programs using alternating paired median measurements", () => {
    const original = lowerToJIR(compile("let x = 10 + 20; return x;"));
    const optimized = lowerToJIR(compile("return 30;"));

    const result = benchmarkJIRComparison(original, optimized, {
      iterations: 25,
      samples: 4,
      warmupIterations: 5,
    });

    expect(result.baseline.sampleTimesMs).toHaveLength(4);
    expect(result.candidate.sampleTimesMs).toHaveLength(4);
    expect(result.baseline.result).toBe(30);
    expect(result.candidate.result).toBe(30);
    expect(result.beneficial).toBe(
      result.candidate.executionTimeMs < result.baseline.executionTimeMs,
    );
    expect(result.candidateWins).toBeGreaterThanOrEqual(0);
    expect(result.candidateWinRate).toBeGreaterThanOrEqual(0);
    expect(result.candidateWinRate).toBeLessThanOrEqual(1);
    expect(result.acceptanceReason.length).toBeGreaterThan(0);
    expect(result.methodology).toContain("7 samples");
    expect(result.coefficientOfVariation).toBeGreaterThanOrEqual(0);
    expect(result.outlierCount).toBeGreaterThanOrEqual(0);
    expect(result.methodology).toContain("Alternating paired");
  });

  it("does not compare programs with different results", () => {
    const original = lowerToJIR(compile("return 10;"));
    const candidate = lowerToJIR(compile("return 11;"));

    expect(() =>
      benchmarkJIRComparison(original, candidate, {
        iterations: 1,
        samples: 1,
        warmupIterations: 0,
      }),
    ).toThrow("Cannot compare benchmark programs with different results.");
  });

  it("rejects invalid iteration counts", () => {
    const jir = lowerToJIR(
      compile("return 10;"),
    );

    expect(() => benchmarkJIR(jir, 0)).toThrow(
      "Iterations must be a positive integer.",
    );
  });

  it("marks comparisons with fewer than seven paired samples unreliable", () => {
    const original = lowerToJIR(compile("let x = 10 + 20; return x;"));
    const optimized = lowerToJIR(compile("return 30;"));
    const result = benchmarkJIRComparison(original, optimized, {
      iterations: 25,
      samples: 4,
      warmupIterations: 5,
    });

    expect(result.meetsAcceptanceCriteria).toBe(false);
    expect(result.acceptanceReason).toContain("at least 7");
  });

  it("reports confidence statistics for paired measurements", () => {
    const original = lowerToJIR(compile("let x = 10 + 20; return x;"));
    const optimized = lowerToJIR(compile("return 30;"));
    const result = benchmarkJIRComparison(original, optimized, {
      iterations: 25,
      samples: 7,
      warmupIterations: 5,
    });
    expect(result.coefficientOfVariation).toBeGreaterThanOrEqual(0);
    expect(result.outlierCount).toBeGreaterThanOrEqual(0);
  });

  it("runs a named workload suite", () => {
    const straightBaseline = lowerToJIR(compile("return 10;"));
    const straightCandidate = lowerToJIR(compile("return 10;"));
    const branchBaseline = lowerToJIR(compile(
      "let x = 1; if (x == 1) { return 2; } else { return 3; }",
    ));
    const branchCandidate = lowerToJIR(compile("return 2;"));
    const loopBaseline = lowerToJIR(compile(
      "let i = 0; while (i < 3) { i = i + 1; } return i;",
    ));
    const loopCandidate = lowerToJIR(compile("return 3;"));

    const workloads = benchmarkJIRWorkloads([
      { name: "straight-line", baseline: straightBaseline, candidate: straightCandidate },
      { name: "branch", baseline: branchBaseline, candidate: branchCandidate },
      { name: "loop", baseline: loopBaseline, candidate: loopCandidate },
    ], { iterations: 10, samples: 7, warmupIterations: 5 });

    expect(workloads.map((workload) => workload.name)).toEqual([
      "straight-line",
      "branch",
      "loop",
    ]);
  });

  it("benchmarks generated JavaScript with code-size metadata", () => {
    const original = lowerToJIR(compile("let x = 10 + 20; return x;"));
    const optimized = lowerToJIR(compile("return 30;"));
    const result = benchmarkJavaScriptComparison(original, optimized, {
      iterations: 10,
      samples: 7,
      warmupIterations: 10,
    });

    expect(result.baselineMs).toBeGreaterThanOrEqual(0);
    expect(result.candidateMs).toBeGreaterThanOrEqual(0);
    expect(result.baselineCodeSizeBytes).toBeGreaterThan(0);
    expect(result.candidateCodeSizeBytes).toBeGreaterThan(0);
    expect(result.candidateWinRate).toBeGreaterThanOrEqual(0);
    expect(result.methodology).toContain("generated-JavaScript");
  });

  it("bounds sample and warmup configuration", () => {
    const jir = lowerToJIR(compile("return 10;"));

    expect(() => benchmarkJIR(jir, { samples: 0 })).toThrow(
      "Samples must be a positive integer.",
    );
    expect(() => benchmarkJIR(jir, { warmupIterations: -1 })).toThrow(
      "Warmup iterations must be an integer between 0 and 1000000.",
    );
    expect(() => benchmarkJIR(jir, { iterations: 10_000_001 })).toThrow(
      "Iterations cannot exceed 10000000.",
    );
    expect(() =>
      benchmarkJIR(jir, { iterations: 100_000, samples: 101 }),
    ).toThrow("Samples cannot exceed 100.");
    expect(() =>
      benchmarkJIR(jir, { iterations: 100_001, samples: 100 }),
    ).toThrow("Total measured executions cannot exceed 10000000.");
  });
});
