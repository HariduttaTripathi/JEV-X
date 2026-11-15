
import { describe, expect, it } from "vitest";
import { compile } from "../../src/compiler/compile.js";
import { lowerToJIR } from "../../src/compiler/jir/lower.js";
import {
  benchmarkJIR,
  benchmarkJIRComparison,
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
