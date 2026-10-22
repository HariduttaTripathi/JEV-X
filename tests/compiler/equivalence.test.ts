
import { describe, expect, it } from "vitest";
import { compile } from "../../src/compiler/compile.js";
import { lowerToJIR } from "../../src/compiler/jir/lower.js";
import { executeJIR } from "../../src/compiler/jir/interpreter.js";
import { optimizeSource } from "../../src/compiler/optimizer/pipeline.js";
import { checkEquivalence } from "../../src/compiler/optimizer/equivalence.js";
import { eliminateDeadCode } from "../../src/compiler/optimizer/deadCode.js";
import type { JIRProgram } from "../../src/compiler/jir/instruction.js";

describe("JEV-X equivalence checker", () => {
  it("accepts an optimization that preserves the result", () => {
    const result = optimizeSource(
      "let a = 5; let x = a + 0; return x;",
    );

    expect(
      checkEquivalence(result.original, result.optimized).equivalent,
    ).toBe(true);
  });

  it("detects programs with different results", () => {
    const original = lowerToJIR(
      compile("let x = 10; return x;"),
    );

    const modified = lowerToJIR(
      compile("let x = 20; return x;"),
    );

    const result = checkEquivalence(original, modified);

    expect(result.equivalent).toBe(false);
    expect(result.originalValue).toBe(10);
    expect(result.optimizedValue).toBe(20);
    expect(result.reason).toContain("different values");
  });

  it("rejects an execution error during equivalence checking", () => {
    const original = lowerToJIR(
      compile("let x = 10 / 0; return x;"),
    );

    const modified = lowerToJIR(
      compile("let x = 10; return x;"),
    );

    const result = checkEquivalence(original, modified);

    expect(result.equivalent).toBe(false);
    expect(result.reason).toContain("Execution failed");
  });

  it("preserves negative-number arithmetic", () => {
    const result = optimizeSource(
      "let x = 0 - 5; return x;",
    );

    expect(executeJIR(result.original).value).toBe(-5);
    expect(executeJIR(result.optimized).value).toBe(-5);

    expect(
      checkEquivalence(result.original, result.optimized).equivalent,
    ).toBe(true);
  });

  it("preserves nested arithmetic and operator precedence", () => {
    const result = optimizeSource(
      "let x = (2 + 3) * (8 - 4); return x;",
    );

    expect(executeJIR(result.original).value).toBe(20);
    expect(executeJIR(result.optimized).value).toBe(20);

    expect(
      checkEquivalence(result.original, result.optimized).equivalent,
    ).toBe(true);
  });

  it("preserves division-by-zero behavior during dead-code elimination", () => {
    const original: JIRProgram = {
      instructions: [
        {
          type: "Binary",
          result: "%t1",
          operator: "/",
          left: { type: "Constant", value: 10 },
          right: { type: "Constant", value: 0 },
        },
        {
          type: "Return",
          value: { type: "Constant", value: 7 },
        },
      ],
    };

    const optimized = eliminateDeadCode(original);

    expect(
      optimized.instructions.some(
        (instruction) =>
          instruction.type === "Binary" &&
          instruction.operator === "/",
      ),
    ).toBe(true);

    expect(() => executeJIR(optimized)).toThrow("Division by zero");
  });

  it("accepts programs that return the same value", () => {
    const original: JIRProgram = {
      instructions: [
        {
          type: "Return",
          value: { type: "Constant", value: 12 },
        },
      ],
    };

    const candidate: JIRProgram = {
      instructions: [
        {
          type: "Return",
          value: { type: "Constant", value: 12 },
        },
      ],
    };

    const result = checkEquivalence(original, candidate);

    expect(result.equivalent).toBe(true);
    expect(result.originalValue).toBe(12);
    expect(result.optimizedValue).toBe(12);
  });

  it("rejects programs with different return behavior", () => {
    const returns: JIRProgram = {
      instructions: [
        {
          type: "Return",
          value: { type: "Constant", value: 5 },
        },
      ],
    };

    const doesNotReturn: JIRProgram = {
      instructions: [],
    };

    const result = checkEquivalence(returns, doesNotReturn);

    expect(result.equivalent).toBe(false);
    expect(result.reason).toContain("return behavior");
  });

  // New edge-case tests

  it("accepts different JIR instruction sequences with the same result", () => {
    const original: JIRProgram = {
      instructions: [
        {
          type: "Binary",
          result: "%t1",
          operator: "+",
          left: { type: "Constant", value: 2 },
          right: { type: "Constant", value: 3 },
        },
        {
          type: "Return",
          value: { type: "Variable", name: "%t1" },
        },
      ],
    };

    const candidate: JIRProgram = {
      instructions: [
        {
          type: "Return",
          value: { type: "Constant", value: 5 },
        },
      ],
    };

    const result = checkEquivalence(original, candidate);

    expect(result.equivalent).toBe(true);
    expect(result.originalValue).toBe(5);
    expect(result.optimizedValue).toBe(5);
  });

  it("detects different results from binary operations", () => {
    const original: JIRProgram = {
      instructions: [
        {
          type: "Binary",
          result: "%t1",
          operator: "+",
          left: { type: "Constant", value: 2 },
          right: { type: "Constant", value: 3 },
        },
        {
          type: "Return",
          value: { type: "Variable", name: "%t1" },
        },
      ],
    };

    const candidate: JIRProgram = {
      instructions: [
        {
          type: "Binary",
          result: "%t1",
          operator: "*",
          left: { type: "Constant", value: 2 },
          right: { type: "Constant", value: 3 },
        },
        {
          type: "Return",
          value: { type: "Variable", name: "%t1" },
        },
      ],
    };

    const result = checkEquivalence(original, candidate);

    expect(result.equivalent).toBe(false);
    expect(result.originalValue).toBe(5);
    expect(result.optimizedValue).toBe(6);
    expect(result.reason).toContain("different values");
  });

  it("preserves division with a nonzero divisor during optimization", () => {
    const result = optimizeSource(
      "let x = 20 / 5; return x;",
    );

    expect(executeJIR(result.original).value).toBe(4);
    expect(executeJIR(result.optimized).value).toBe(4);

    expect(
      checkEquivalence(result.original, result.optimized).equivalent,
    ).toBe(true);
  });

  it("rejects a candidate that hides a division-by-zero error", () => {
    const original: JIRProgram = {
      instructions: [
        {
          type: "Binary",
          result: "%t1",
          operator: "/",
          left: { type: "Constant", value: 10 },
          right: { type: "Constant", value: 0 },
        },
        {
          type: "Return",
          value: { type: "Variable", name: "%t1" },
        },
      ],
    };

    const candidate: JIRProgram = {
      instructions: [
        {
          type: "Return",
          value: { type: "Constant", value: 10 },
        },
      ],
    };

    const result = checkEquivalence(original, candidate);

    expect(result.equivalent).toBe(false);
    expect(result.reason).toContain("Execution failed");
  });
});


