
import { describe, expect, it } from "vitest";
import { optimizeInstructions } from "../../src/compiler/optimizer/constantRules.js";
import type { Instruction } from "../../src/compiler/jir/instruction.js";

describe("JEV-X optimizer", () => {
  it("simplifies x + 0 to x", () => {
    const result = optimizeInstructions([
      {
        type: "Binary",
        result: "%t1",
        operator: "+",
        left: { type: "Variable", name: "x" },
        right: { type: "Constant", value: 0 },
      },
    ]);

    expect(result).toEqual([
      {
        type: "Assign",
        variable: "%t1",
        value: { type: "Variable", name: "x" },
      },
    ]);
  });

  it("keeps an operation when no rule applies", () => {
    const result = optimizeInstructions([
      {
        type: "Binary",
        result: "%t1",
        operator: "*",
        left: { type: "Variable", name: "x" },
        right: { type: "Constant", value: 3 },
      },
    ]);

    expect(result).toEqual([
      {
        type: "Binary",
        result: "%t1",
        operator: "*",
        left: { type: "Variable", name: "x" },
        right: { type: "Constant", value: 3 },
      },
    ]);
  });

  it("folds addition of two constants", () => {
    const result = optimizeInstructions([
      {
        type: "Binary",
        result: "%t1",
        operator: "+",
        left: { type: "Constant", value: 10 },
        right: { type: "Constant", value: 20 },
      },
    ]);

    expect(result).toEqual([
      {
        type: "Assign",
        variable: "%t1",
        value: { type: "Constant", value: 30 },
      },
    ]);
  });

  it("folds multiplication of two constants", () => {
    const result = optimizeInstructions([
      {
        type: "Binary",
        result: "%t1",
        operator: "*",
        left: { type: "Constant", value: 6 },
        right: { type: "Constant", value: 7 },
      },
    ]);

    expect(result).toEqual([
      {
        type: "Assign",
        variable: "%t1",
        value: { type: "Constant", value: 42 },
      },
    ]);
  });

  it("does not fold division by zero", () => {
    const result = optimizeInstructions([
      {
        type: "Binary",
        result: "%t1",
        operator: "/",
        left: { type: "Constant", value: 10 },
        right: { type: "Constant", value: 0 },
      },
    ]);

    expect(result).toEqual([
      {
        type: "Binary",
        result: "%t1",
        operator: "/",
        left: { type: "Constant", value: 10 },
        right: { type: "Constant", value: 0 },
      },
    ]);
  });

  it("propagates constants between instructions", () => {
    const instructions: Instruction[] = [
      {
        type: "Assign",
        variable: "a",
        value: { type: "Constant", value: 10 },
      },
      {
        type: "Binary",
        result: "%t1",
        operator: "+",
        left: { type: "Variable", name: "a" },
        right: { type: "Constant", value: 5 },
      },
      {
        type: "Assign",
        variable: "b",
        value: { type: "Variable", name: "%t1" },
      },
      {
        type: "Return",
        value: { type: "Variable", name: "b" },
      },
    ];

    const result = optimizeInstructions(instructions);

    expect(result).toEqual([
      {
        type: "Assign",
        variable: "a",
        value: { type: "Constant", value: 10 },
      },
      {
        type: "Assign",
        variable: "%t1",
        value: { type: "Constant", value: 15 },
      },
      {
        type: "Assign",
        variable: "b",
        value: { type: "Constant", value: 15 },
      },
      {
        type: "Return",
        value: { type: "Constant", value: 15 },
      },
    ]);
  });

  it("preserves unknown variables during propagation", () => {
    const instructions: Instruction[] = [
      {
        type: "Binary",
        result: "%t1",
        operator: "+",
        left: { type: "Variable", name: "unknown" },
        right: { type: "Constant", value: 5 },
      },
      {
        type: "Return",
        value: { type: "Variable", name: "%t1" },
      },
    ];

    const result = optimizeInstructions(instructions);

    expect(result).toEqual(instructions);
  });
});

