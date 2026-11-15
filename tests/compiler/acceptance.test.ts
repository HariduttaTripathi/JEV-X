
import { describe, expect, it } from "vitest";
import { compile } from "../../src/compiler/compile.js";
import { lowerToJIR } from "../../src/compiler/jir/lower.js";
import { executeJIR } from "../../src/compiler/jir/interpreter.js";
import { optimizeSource } from "../../src/compiler/optimizer/pipeline.js";
import { checkEquivalence } from "../../src/compiler/optimizer/equivalence.js";
import { eliminateDeadCode } from "../../src/compiler/optimizer/deadCode.js";
import { evaluateAcceptance } from "../../src/compiler/optimizer/acceptance.js";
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

    // The unused division must remain because it throws at runtime.
    expect(
      optimized.instructions.some(
        (instruction) =>
          instruction.type === "Binary" &&
          instruction.operator === "/",
      ),
    ).toBe(true);

    expect(() => executeJIR(optimized)).toThrow("Division by zero");
  });

  it("accepts two programs with the same returned value", () => {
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

  it("rejects a program that returns when the other does not", () => {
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
});

describe("JEV-X acceptance policy", () => {
  it("accepts a valid, equivalent candidate with fewer instructions", () => {
    const original: JIRProgram = {
      instructions: [
        {
          type: "Binary",
          result: "%t1",
          operator: "+",
          left: { type: "Constant", value: 10 },
          right: { type: "Constant", value: 20 },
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
          value: { type: "Constant", value: 30 },
        },
      ],
    };

    const result = evaluateAcceptance(original, candidate);

    expect(result.accepted).toBe(true);
    expect(result.originalInstructionCount).toBe(2);
    expect(result.candidateInstructionCount).toBe(1);
  });

  it("rejects an invalid original program", () => {
    const original: JIRProgram = {
      instructions: [
        {
          type: "Return",
          value: { type: "Variable", name: "missing" },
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

    const result = evaluateAcceptance(original, candidate);

    expect(result.accepted).toBe(false);
    expect(result.reason).toContain("Original JIR is invalid");
  });

  it("rejects an invalid candidate program", () => {
    const original: JIRProgram = {
      instructions: [
        {
          type: "Return",
          value: { type: "Constant", value: 10 },
        },
      ],
    };

    const candidate: JIRProgram = {
      instructions: [
        {
          type: "Return",
          value: { type: "Variable", name: "missing" },
        },
      ],
    };

    const result = evaluateAcceptance(original, candidate);

    expect(result.accepted).toBe(false);
    expect(result.reason).toContain("Candidate JIR is invalid");
  });

  it("rejects a candidate that changes the program result", () => {
    const original: JIRProgram = {
      instructions: [
        {
          type: "Return",
          value: { type: "Constant", value: 10 },
        },
      ],
    };

    const candidate: JIRProgram = {
      instructions: [
        {
          type: "Return",
          value: { type: "Constant", value: 20 },
        },
      ],
    };

    const result = evaluateAcceptance(original, candidate);

    expect(result.accepted).toBe(false);
    expect(result.reason).toContain("Equivalence check failed");
  });

  it("rejects an equivalent candidate that increases instruction count", () => {
    const original: JIRProgram = {
      instructions: [
        {
          type: "Return",
          value: { type: "Constant", value: 10 },
        },
      ],
    };

    const candidate: JIRProgram = {
      instructions: [
        {
          type: "Assign",
          variable: "x",
          value: { type: "Constant", value: 10 },
        },
        {
          type: "Return",
          value: { type: "Variable", name: "x" },
        },
      ],
    };

    const result = evaluateAcceptance(original, candidate);

    expect(result.accepted).toBe(false);
    expect(result.reason.toLowerCase()).toContain("instruction");
    expect(result.originalInstructionCount).toBe(1);
    expect(result.candidateInstructionCount).toBe(2);
  });

  it("rejects a candidate that introduces a runtime error", () => {
    const original: JIRProgram = {
      instructions: [
        {
          type: "Return",
          value: { type: "Constant", value: 10 },
        },
      ],
    };

    const candidate: JIRProgram = {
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
          value: { type: "Constant", value: 10 },
        },
      ],
    };

    const result = evaluateAcceptance(original, candidate);

    expect(result.accepted).toBe(false);
    expect(result.reason).toContain("Equivalence check failed");
  });

  it("rejects a candidate that changes return behavior", () => {
    const original: JIRProgram = {
      instructions: [
        {
          type: "Return",
          value: { type: "Constant", value: 10 },
        },
      ],
    };

    const candidate: JIRProgram = {
      instructions: [],
    };

    const result = evaluateAcceptance(original, candidate);

    expect(result.accepted).toBe(false);
    expect(result.reason).toContain("Equivalence check failed");
  });
});




