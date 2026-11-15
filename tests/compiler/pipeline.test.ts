
import { describe, expect, it } from "vitest";

import {
  optimizeSource,
  optimizeSourceWithReport,
} from "../../src/compiler/optimizer/pipeline.js";
import { executeJIR } from "../../src/compiler/jir/interpreter.js";
import { checkEquivalence } from "../../src/compiler/optimizer/equivalence.js";

describe("JEV-X optimization pipeline", () => {
  it("generates and verifies original and optimized JIR", () => {
    const result = optimizeSource(
      "let x = 10 + 20; return x;",
    );

    expect(result.original.instructions.length).toBeGreaterThan(0);
    expect(result.optimized.instructions.length).toBeGreaterThan(0);
    expect(result.accepted).toBe(true);
  });

  it("rejects invalid source code", () => {
    expect(() =>
      optimizeSource("return missing;"),
    ).toThrow("Variable 'missing' is not declared");
  });

  it("removes dead computations and preserves the result", () => {
    const result = optimizeSource(
      "let x = 10 + 20; let y = 5 + 6; return x;",
    );

    expect(result.accepted).toBe(true);

    expect(result.optimized.instructions.length).toBeLessThan(
      result.original.instructions.length,
    );

    const execution = executeJIR(result.optimized);

    expect(execution.returned).toBe(true);
    expect(execution.value).toBe(30);
  });

  it("preserves nested arithmetic and operator precedence", () => {
    const result = optimizeSource(
      "let x = (2 + 3) * (8 - 4); return x;",
    );

    expect(result.accepted).toBe(true);
    expect(executeJIR(result.original).value).toBe(20);
    expect(executeJIR(result.optimized).value).toBe(20);

    expect(
      checkEquivalence(result.original, result.optimized).equivalent,
    ).toBe(true);
  });

  it("preserves negative-number arithmetic", () => {
    const result = optimizeSource(
      "let x = 0 - 5; return x;",
    );

    expect(result.accepted).toBe(true);
    expect(executeJIR(result.original).value).toBe(-5);
    expect(executeJIR(result.optimized).value).toBe(-5);

    expect(
      checkEquivalence(result.original, result.optimized).equivalent,
    ).toBe(true);
  });

  it("propagates constants through variable assignments", () => {
    const result = optimizeSource(
      "let a = 10; let b = a + 5; return b;",
    );

    expect(result.accepted).toBe(true);
    expect(executeJIR(result.original).value).toBe(15);
    expect(executeJIR(result.optimized).value).toBe(15);

    expect(
      checkEquivalence(result.original, result.optimized).equivalent,
    ).toBe(true);
  });

  it("simplifies arithmetic identities without changing results", () => {
    const result = optimizeSource(
      "let x = 10; let y = x + 0; return y;",
    );

    expect(result.accepted).toBe(true);
    expect(executeJIR(result.original).value).toBe(10);
    expect(executeJIR(result.optimized).value).toBe(10);

    expect(
      checkEquivalence(result.original, result.optimized).equivalent,
    ).toBe(true);
  });

  it("records optimization rules in the statistics", () => {
    const result = optimizeSource(
      "let x = 10 + 20; return x;",
    );

    expect(result.statistics.appliedRules.length).toBeGreaterThan(0);
    expect(result.statistics.accepted).toBe(true);

    expect(
      result.statistics.originalInstructionCount,
    ).toBeGreaterThan(result.statistics.optimizedInstructionCount);
  });

  it("includes optimization statistics in the final report", () => {
    const result = optimizeSourceWithReport(
      "let x = 10 + 20; return x;",
    );

    expect(result.report.reductionPercentage).toBeGreaterThan(0);
    expect(result.report.executionResultsMatch).toBe(true);
    expect(result.report.appliedRules.length).toBeGreaterThan(0);
    expect(result.report.benchmark.samples).toBe(7);
    expect(
      result.report.benchmarkComparison?.candidate.executionTimeMs,
    ).toBe(result.report.benchmark.executionTimeMs);
  });
});


