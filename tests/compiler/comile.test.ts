
import { describe, expect, it } from "vitest";

import {
  optimizeInstructionsWithTrace,
} from "../../src/compiler/optimizer/constantRules.js";

import {
  eliminateDeadCodeWithTrace,
} from "../../src/compiler/optimizer/deadCode.js";

import type {
  Instruction,
  JIRProgram,
} from "../../src/compiler/jir/instruction.js";

describe("JEV-X optimization rules", () => {
  it("records constant folding when constants are evaluated", () => {
    const instructions: Instruction[] = [
      {
        type: "Binary",
        result: "%t1",
        operator: "+",
        left: { type: "Constant", value: 10 },
        right: { type: "Constant", value: 20 },
      },
    ];

    const result = optimizeInstructionsWithTrace(instructions);

    expect(result.appliedRules).toContain("constant-folding");
    expect(result.instructions[0]).toEqual({
      type: "Assign",
      variable: "%t1",
      value: { type: "Constant", value: 30 },
    });
  });

  it("records constant propagation when a variable is replaced", () => {
    const instructions: Instruction[] = [
      {
        type: "Assign",
        variable: "x",
        value: { type: "Constant", value: 5 },
      },
      {
        type: "Binary",
        result: "%t1",
        operator: "+",
        left: { type: "Variable", name: "x" },
        right: { type: "Constant", value: 2 },
      },
    ];

    const result = optimizeInstructionsWithTrace(instructions);

    expect(result.appliedRules).toContain("constant-propagation");
    expect(result.appliedRules).toContain("constant-folding");
    expect(result.instructions[1]).toEqual({
      type: "Assign",
      variable: "%t1",
      value: { type: "Constant", value: 7 },
    });
  });

  it.each([
    {
      name: "x + 0",
      operator: "+" as const,
      left: { type: "Variable" as const, name: "x" },
      right: { type: "Constant" as const, value: 0 },
    },
    {
      name: "x - 0",
      operator: "-" as const,
      left: { type: "Variable" as const, name: "x" },
      right: { type: "Constant" as const, value: 0 },
    },
    {
      name: "x * 1",
      operator: "*" as const,
      left: { type: "Variable" as const, name: "x" },
      right: { type: "Constant" as const, value: 1 },
    },
    {
      name: "x / 1",
      operator: "/" as const,
      left: { type: "Variable" as const, name: "x" },
      right: { type: "Constant" as const, value: 1 },
    },
  ])("simplifies the arithmetic identity $name", ({ operator, left, right }) => {
    const result = optimizeInstructionsWithTrace([
      {
        type: "Binary",
        result: "%t1",
        operator,
        left,
        right,
      },
    ]);

    expect(result.appliedRules).toContain(
      "arithmetic-identity-simplification",
    );

    expect(result.instructions[0]).toEqual({
      type: "Assign",
      variable: "%t1",
      value: left,
    });
  });

  it("does not report arithmetic identity when no identity applies", () => {
    const result = optimizeInstructionsWithTrace([
      {
        type: "Binary",
        result: "%t1",
        operator: "+",
        left: { type: "Variable", name: "x" },
        right: { type: "Variable", name: "y" },
      },
    ]);

    expect(result.appliedRules).not.toContain(
      "arithmetic-identity-simplification",
    );

    expect(result.instructions[0].type).toBe("Binary");
  });

  it("does not fold division by zero into a constant", () => {
    const result = optimizeInstructionsWithTrace([
      {
        type: "Binary",
        result: "%t1",
        operator: "/",
        left: { type: "Constant", value: 10 },
        right: { type: "Constant", value: 0 },
      },
    ]);

    expect(result.instructions[0].type).toBe("Binary");
    expect(result.appliedRules).not.toContain("constant-folding");
  });

  it("removes unused computations and records dead-code elimination", () => {
    const program: JIRProgram = {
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
          value: { type: "Constant", value: 5 },
        },
      ],
    };

    const result = eliminateDeadCodeWithTrace(program);

    expect(result.program.instructions).toHaveLength(1);
    expect(result.program.instructions[0].type).toBe("Return");
    expect(result.appliedRules).toContain("dead-code-elimination");
  });

  it("preserves a potentially failing division even if its result is unused", () => {
    const program: JIRProgram = {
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
          value: { type: "Constant", value: 5 },
        },
      ],
    };

    const result = eliminateDeadCodeWithTrace(program);

    expect(result.program.instructions).toHaveLength(2);
    expect(result.program.instructions[0].type).toBe("Binary");
    expect(result.appliedRules).not.toContain(
      "dead-code-elimination",
    );
  });

  // Additional edge-case tests

  it("folds arithmetic involving negative constants correctly", () => {
    const result = optimizeInstructionsWithTrace([
      {
        type: "Binary",
        result: "%t1",
        operator: "+",
        left: { type: "Constant", value: -5 },
        right: { type: "Constant", value: 2 },
      },
    ]);

    expect(result.instructions[0]).toEqual({
      type: "Assign",
      variable: "%t1",
      value: { type: "Constant", value: -3 },
    });

    expect(result.appliedRules).toContain("constant-folding");
  });

  it("folds multiplication by zero correctly", () => {
    const result = optimizeInstructionsWithTrace([
      {
        type: "Binary",
        result: "%t1",
        operator: "*",
        left: { type: "Constant", value: 5 },
        right: { type: "Constant", value: 0 },
      },
    ]);

    expect(result.instructions[0]).toEqual({
      type: "Assign",
      variable: "%t1",
      value: { type: "Constant", value: 0 },
    });

    expect(result.appliedRules).toContain("constant-folding");
  });

  it("does not fold arithmetic that produces a non-finite result", () => {
    const result = optimizeInstructionsWithTrace([
      {
        type: "Binary",
        result: "%t1",
        operator: "*",
        left: { type: "Constant", value: Number.MAX_VALUE },
        right: { type: "Constant", value: Number.MAX_VALUE },
      },
    ]);

    expect(result.instructions[0].type).toBe("Binary");
    expect(result.appliedRules).not.toContain("constant-folding");
  });
});

