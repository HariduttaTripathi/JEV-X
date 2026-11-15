import { describe, expect, it } from "vitest";

import { executeJIR } from "../../src/compiler/jir/interpreter.js";
import type { Instruction, JIRProgram } from "../../src/compiler/jir/instruction.js";
import {
  eliminateCommonSubexpressions,
} from "../../src/compiler/optimizer/commonSubexpressionElimination.js";
import { simplifyCFG } from "../../src/compiler/optimizer/cfgSimplification.js";
import { propagateCopies } from "../../src/compiler/optimizer/copyPropagation.js";
import { OptimizationPassManager } from "../../src/compiler/optimizer/passManager.js";

describe("deterministic optimization passes", () => {
  it("propagates copies through assignments and returns", () => {
    const result = propagateCopies([
      {
        type: "Assign",
        variable: "copy",
        value: { type: "Variable", name: "source" },
      },
      {
        type: "Assign",
        variable: "result",
        value: { type: "Variable", name: "copy" },
      },
      { type: "Return", value: { type: "Variable", name: "result" } },
    ]);

    expect(result.instructions).toEqual([
      {
        type: "Assign",
        variable: "copy",
        value: { type: "Variable", name: "source" },
      },
      {
        type: "Assign",
        variable: "result",
        value: { type: "Variable", name: "source" },
      },
      { type: "Return", value: { type: "Variable", name: "source" } },
    ]);
    expect(result.appliedRules).toContain("copy-propagation");
  });

  it("eliminates repeated expressions but invalidates them after operand writes", () => {
    const commonExpression: Instruction[] = [
      {
        type: "Binary",
        result: "first",
        operator: "+",
        left: { type: "Variable", name: "a" },
        right: { type: "Variable", name: "b" },
      },
      {
        type: "Binary",
        result: "second",
        operator: "+",
        left: { type: "Variable", name: "a" },
        right: { type: "Variable", name: "b" },
      },
      { type: "Return", value: { type: "Variable", name: "second" } },
    ];
    const eliminated = eliminateCommonSubexpressions(commonExpression);

    expect(eliminated.instructions[1]).toEqual({
      type: "Assign",
      variable: "second",
      value: { type: "Variable", name: "first" },
    });

    const redefinedOperand = eliminateCommonSubexpressions([
      ...commonExpression.slice(0, 1),
      { type: "Assign", variable: "a", value: { type: "Constant", value: 9 } },
      commonExpression[1]!,
      commonExpression[2]!,
    ]);
    expect(redefinedOperand.instructions[2]?.type).toBe("Binary");
  });

  it("folds constant branches and removes unreachable blocks", () => {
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
        { type: "Return", value: { type: "Constant", value: 10 } },
        { type: "Label", name: "NO" },
        { type: "Return", value: { type: "Constant", value: 20 } },
      ],
    };

    const result = simplifyCFG(program);
    expect(result.appliedRules).toContain("cfg-simplification");
    expect(result.program.instructions).toEqual([
      { type: "Label", name: "YES" },
      { type: "Return", value: { type: "Constant", value: 10 } },
    ]);
    expect(executeJIR(result.program)).toEqual(executeJIR(program));
  });

  it("does not invalidate phi predecessor references during CFG simplification", () => {
    const program: JIRProgram = {
      instructions: [
        { type: "Assign", variable: "condition", value: { type: "Constant", value: 1 } },
        {
          type: "Branch",
          condition: {
            operator: "==",
            left: { type: "Variable", name: "condition" },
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

    const result = simplifyCFG(program);
    expect(result.program).toEqual(program);
    expect(result.appliedRules).toEqual([]);
    expect(executeJIR(result.program)).toEqual(executeJIR(program));
  });
});

describe("optimization pass manager", () => {
  it("runs configured passes to a stable, verified candidate", () => {
    const program: JIRProgram = {
      instructions: [
        { type: "Assign", variable: "x", value: { type: "Constant", value: 2 } },
        {
          type: "Binary",
          result: "result",
          operator: "*",
          left: { type: "Variable", name: "x" },
          right: { type: "Constant", value: 4 },
        },
        { type: "Return", value: { type: "Variable", name: "result" } },
      ],
    };
    const result = new OptimizationPassManager().run(program);

    expect(result.program.instructions.length).toBeLessThan(
      program.instructions.length,
    );
    expect(result.appliedPasses).toContain("constant-rules");
    expect(result.appliedPasses).toContain("dead-code-elimination");
    expect(result.iterations).toBeGreaterThan(0);
    expect(executeJIR(result.program)).toEqual(executeJIR(program));
  });

  it("rejects a pass cycle instead of looping indefinitely", () => {
    const pass = {
      name: "toggle-constant",
      run(program: JIRProgram) {
        const instructions = program.instructions.map((instruction) =>
          instruction.type === "Assign" && instruction.variable === "x"
            ? {
                ...instruction,
                value: {
                  type: "Constant" as const,
                  value:
                    instruction.value.type === "Constant" &&
                    instruction.value.value === 1
                      ? 2
                      : 1,
                },
              }
            : instruction,
        );
        return {
          program: { instructions },
          appliedRules: ["toggle-constant"],
        };
      },
    };

    expect(() =>
      new OptimizationPassManager({ passes: [pass] }).run({
        instructions: [
          { type: "Assign", variable: "x", value: { type: "Constant", value: 1 } },
          { type: "Return", value: { type: "Variable", name: "x" } },
        ],
      }),
    ).toThrow("entered a cycle");
  });
});
