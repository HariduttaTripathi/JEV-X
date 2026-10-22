
import { describe, expect, it } from "vitest";
import { compile } from "../../src/compiler/compile.js";
import { lowerToJIR } from "../../src/compiler/jir/lower.js";
import { benchmarkJIR } from "../../src/compiler/benchmark/benchmark.js";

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
  });

  it("rejects invalid iteration counts", () => {
    const jir = lowerToJIR(
      compile("return 10;"),
    );

    expect(() => benchmarkJIR(jir, 0)).toThrow(
      "Iterations must be a positive integer.",
    );
  });
});
