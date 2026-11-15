import { describe, expect, it } from "vitest";

import type { Instruction, JIRProgram } from "../../src/compiler/jir/instruction.js";
import { executeJIR } from "../../src/compiler/jir/interpreter.js";
import { eliminateCommonSubexpressions } from "../../src/compiler/optimizer/commonSubexpressionElimination.js";
import { propagateCopies } from "../../src/compiler/optimizer/copyPropagation.js";
import { simplifyCFG } from "../../src/compiler/optimizer/cfgSimplification.js";
import {
  OptimizationPassManager,
  type OptimizationPass,
} from "../../src/compiler/optimizer/passManager.js";
import { eliminateDeadCode } from "../../src/compiler/optimizer/deadCode.js";
import { hoistLoopInvariants } from "../../src/compiler/optimizer/loopInvariantCodeMotion.js";
import { reduceStrength } from "../../src/compiler/optimizer/strengthReduction.js";

describe("optimization passes", () => {
  it("propagates copies within a block", () => {
    const instructions: Instruction[] = [
      { type: "Assign", variable: "source", value: { type: "Constant", value: 4 } },
      { type: "Assign", variable: "copy", value: { type: "Variable", name: "source" } },
      { type: "Return", value: { type: "Variable", name: "copy" } },
    ];

    const result = propagateCopies(instructions);
    expect(result.appliedRules).toEqual(["copy-propagation"]);
    expect(result.instructions.at(-1)).toEqual({
      type: "Return",
      value: { type: "Variable", name: "source" },
    });
  });

  it("does not propagate a copy across redefinition of its source", () => {
    const instructions: Instruction[] = [
      { type: "Assign", variable: "source", value: { type: "Constant", value: 4 } },
      { type: "Assign", variable: "copy", value: { type: "Variable", name: "source" } },
      { type: "Assign", variable: "source", value: { type: "Constant", value: 8 } },
      { type: "Return", value: { type: "Variable", name: "copy" } },
    ];

    const result = propagateCopies(instructions);
    expect(result.appliedRules).toEqual([]);
    expect(result.instructions.at(-1)).toEqual({
      type: "Return",
      value: { type: "Variable", name: "copy" },
    });
  });

  it("eliminates repeated expressions only while their operands are unchanged", () => {
    const instructions: Instruction[] = [
      { type: "Assign", variable: "x", value: { type: "Constant", value: 2 } },
      { type: "Assign", variable: "y", value: { type: "Constant", value: 3 } },
      {
        type: "Binary",
        result: "first",
        operator: "+",
        left: { type: "Variable", name: "x" },
        right: { type: "Variable", name: "y" },
      },
      {
        type: "Binary",
        result: "second",
        operator: "+",
        left: { type: "Variable", name: "x" },
        right: { type: "Variable", name: "y" },
      },
      { type: "Return", value: { type: "Variable", name: "second" } },
    ];

    const result = eliminateCommonSubexpressions(instructions);
    expect(result.appliedRules).toEqual([
      "common-subexpression-elimination",
    ]);
    expect(result.instructions[3]).toEqual({
      type: "Assign",
      variable: "second",
      value: { type: "Variable", name: "first" },
    });
    expect(executeJIR({ instructions: result.instructions }).value).toBe(5);
  });

  it("does not reuse an expression after an operand is redefined", () => {
    const instructions: Instruction[] = [
      { type: "Assign", variable: "x", value: { type: "Constant", value: 2 } },
      { type: "Assign", variable: "y", value: { type: "Constant", value: 3 } },
      {
        type: "Binary",
        result: "first",
        operator: "+",
        left: { type: "Variable", name: "x" },
        right: { type: "Variable", name: "y" },
      },
      { type: "Assign", variable: "x", value: { type: "Constant", value: 5 } },
      {
        type: "Binary",
        result: "second",
        operator: "+",
        left: { type: "Variable", name: "x" },
        right: { type: "Variable", name: "y" },
      },
    ];

    const result = eliminateCommonSubexpressions(instructions);
    expect(result.instructions[4]?.type).toBe("Binary");
    expect(result.appliedRules).toEqual([]);
  });

  it("simplifies constant branches and prunes unreachable blocks", () => {
    const program: JIRProgram = {
      instructions: [
        {
          type: "Branch",
          condition: {
            operator: "==",
            left: { type: "Constant", value: 1 },
            right: { type: "Constant", value: 1 },
          },
          trueTarget: "YES",
          falseTarget: "NO",
        },
        { type: "Label", name: "YES" },
        { type: "Return", value: { type: "Constant", value: 7 } },
        { type: "Label", name: "NO" },
        { type: "Return", value: { type: "Constant", value: 0 } },
      ],
    };

    const result = simplifyCFG(program);
    expect(result.appliedRules).toEqual(["cfg-simplification"]);
    expect(result.program.instructions).toEqual([
      { type: "Label", name: "YES" },
      { type: "Return", value: { type: "Constant", value: 7 } },
    ]);
    expect(executeJIR(result.program).value).toBe(7);

    const managedResult = new OptimizationPassManager().run(program);
    expect(executeJIR(managedResult.program).value).toBe(7);
    expect(managedResult.appliedPasses).toContain("cfg-simplification");
  });

  it("defers CFG simplification when phi predecessors need repair", () => {
    const program: JIRProgram = {
      instructions: [
        {
          type: "Branch",
          condition: {
            operator: "==",
            left: { type: "Constant", value: 1 },
            right: { type: "Constant", value: 1 },
          },
          trueTarget: "YES",
          falseTarget: "NO",
        },
        { type: "Label", name: "YES" },
        { type: "Assign", variable: "yes#1", value: { type: "Constant", value: 10 } },
        { type: "Jump", target: "MERGE" },
        { type: "Label", name: "NO" },
        { type: "Assign", variable: "no#1", value: { type: "Constant", value: 20 } },
        { type: "Jump", target: "MERGE" },
        { type: "Label", name: "MERGE" },
        {
          type: "Phi",
          result: "value#1",
          incoming: [
            { blockId: "B2", value: { type: "Variable", name: "yes#1" } },
            { blockId: "B3", value: { type: "Variable", name: "no#1" } },
          ],
        },
        { type: "Return", value: { type: "Variable", name: "value#1" } },
      ],
    };

    expect(simplifyCFG(program)).toEqual({
      program: { instructions: [...program.instructions] },
      appliedRules: [],
    });
  });

  it("preserves arithmetic that can fail even when its result is unused", () => {
    const program: JIRProgram = {
      instructions: [
        {
          type: "Binary",
          result: "overflow",
          operator: "*",
          left: { type: "Constant", value: Number.MAX_VALUE },
          right: { type: "Constant", value: 2 },
        },
        { type: "Return", value: { type: "Constant", value: 1 } },
      ],
    };

    expect(eliminateDeadCode(program).instructions).toHaveLength(2);
  });

  it("reduces multiplication by two without changing the result", () => {
    const instructions: Instruction[] = [
      { type: "Assign", variable: "value", value: { type: "Constant", value: -7 } },
      {
        type: "Binary",
        result: "doubled",
        operator: "*",
        left: { type: "Constant", value: 2 },
        right: { type: "Variable", name: "value" },
      },
      { type: "Return", value: { type: "Variable", name: "doubled" } },
    ];

    const result = reduceStrength(instructions);
    expect(result.appliedRules).toEqual(["strength-reduction"]);
    expect(result.instructions[1]).toEqual({
      type: "Binary",
      result: "doubled",
      operator: "+",
      left: { type: "Variable", name: "value" },
      right: { type: "Variable", name: "value" },
    });
    expect(executeJIR({ instructions: result.instructions }).value).toBe(-14);
  });

  it("hoists a loop-invariant constant assignment to a unique preheader", () => {
    const instructions: Instruction[] = [
      { type: "Assign", variable: "initial", value: { type: "Constant", value: 0 } },
      { type: "Jump", target: "LOOP" },
      { type: "Label", name: "LOOP" },
      { type: "Assign", variable: "limit", value: { type: "Constant", value: 4 } },
      {
        type: "Branch",
        condition: {
          operator: "<",
          left: { type: "Constant", value: 0 },
          right: { type: "Constant", value: 1 },
        },
        trueTarget: "BODY",
        falseTarget: "EXIT",
      },
      { type: "Label", name: "BODY" },
      {
        type: "Binary",
        result: "temporary",
        operator: "+",
        left: { type: "Variable", name: "limit" },
        right: { type: "Constant", value: 1 },
      },
      { type: "Jump", target: "LOOP" },
      { type: "Label", name: "EXIT" },
      { type: "Return", value: { type: "Constant", value: 0 } },
    ];

    const result = hoistLoopInvariants(instructions);
    expect(result.appliedRules).toEqual(["loop-invariant-code-motion"]);
    expect(result.instructions.slice(0, 3)).toEqual([
      { type: "Assign", variable: "initial", value: { type: "Constant", value: 0 } },
      { type: "Assign", variable: "limit", value: { type: "Constant", value: 4 } },
      { type: "Jump", target: "LOOP" },
    ]);
    expect(result.instructions.some(
      (instruction) =>
        instruction.type === "Assign" &&
        instruction.variable === "limit",
    )).toBe(true);
    expect(
      result.instructions.filter(
        (instruction) =>
          instruction.type === "Assign" &&
          instruction.variable === "limit",
      ),
    ).toHaveLength(1);
  });
});

describe("optimization pass manager", () => {
  it("runs configured passes to a stable result and records changes", () => {
    const program: JIRProgram = {
      instructions: [
        { type: "Assign", variable: "alias", value: { type: "Constant", value: 5 } },
        { type: "Return", value: { type: "Variable", name: "alias" } },
      ],
    };

    const result = new OptimizationPassManager().run(program);
    expect(result.program.instructions).toEqual([
      { type: "Return", value: { type: "Constant", value: 5 } },
    ]);
    expect(result.appliedPasses).toContain("dead-code-elimination");
    expect(result.iterations).toBeGreaterThan(0);
    expect(executeJIR(result.program).value).toBe(5);
  });

  it("rejects a pass sequence that oscillates instead of converging", () => {
    const oscillatingPass: OptimizationPass = {
      name: "toggle-return",
      run(program) {
        const returnInstruction = program.instructions[0];
        if (returnInstruction?.type !== "Return") {
          return { program, appliedRules: [] };
        }
        const value =
          returnInstruction.value.type === "Constant" &&
          returnInstruction.value.value === 0
            ? 1
            : 0;
        return {
          program: {
            instructions: [
              { type: "Return", value: { type: "Constant", value } },
            ],
          },
          appliedRules: ["toggle"],
        };
      },
    };

    expect(() =>
      new OptimizationPassManager({
        passes: [oscillatingPass],
        maxIterations: 4,
      }).run({
        instructions: [
          { type: "Return", value: { type: "Constant", value: 0 } },
        ],
      }),
    ).toThrow("entered a cycle");
  });
});
