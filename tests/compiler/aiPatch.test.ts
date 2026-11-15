import { describe, expect, it } from "vitest";

import {
  applyOptimizationPatch,
  type OptimizationPatch,
} from "../../src/compiler/ai/patch.js";
import type { Instruction, JIRProgram } from "../../src/compiler/jir/instruction.js";

function patchFor(
  expected: Instruction,
  change: OptimizationPatch["changes"][number],
  transformation: OptimizationPatch["transformation_name"],
  targetBlock: string | null = null,
): OptimizationPatch {
  const index =
    change.instruction_index;
  return {
    schema_version: "1.0",
    candidate_id: "candidate-1",
    target_block: targetBlock,
    transformation_name: transformation,
    preconditions: [
      {
        kind: "instruction_matches",
        instruction_index: index,
        expected_instruction: expected,
      },
    ],
    changes: [change],
    expected_effect: "Reduce the selected instruction.",
    explanation: "A focused, allowlisted optimization.",
    confidence: 1,
  };
}

describe("AI optimization patch boundary", () => {
  it("applies a verified constant-folding patch", () => {
    const binary: Instruction = {
      type: "Binary",
      result: "%t1",
      operator: "+",
      left: { type: "Constant", value: 2 },
      right: { type: "Constant", value: 3 },
    };
    const program: JIRProgram = {
      instructions: [
        binary,
        { type: "Return", value: { type: "Variable", name: "%t1" } },
      ],
    };
    const patch = patchFor(
      binary,
      {
        action: "replace_instruction",
        instruction_index: 0,
        expected_instruction: binary,
        replacement_instruction: {
          type: "Assign",
          variable: "%t1",
          value: { type: "Constant", value: 5 },
        },
      },
      "constant_folding",
      "B1",
    );

    const result = applyOptimizationPatch(program, patch);

    expect(result.applied).toBe(true);
    expect(result.acceptance?.accepted).toBe(true);
    expect(result.candidate?.instructions[0]).toEqual(
      patch.changes[0]?.action === "replace_instruction"
        ? patch.changes[0].replacement_instruction
        : undefined,
    );
  });

  it("applies a supported arithmetic identity", () => {
    const binary: Instruction = {
      type: "Binary",
      result: "%t1",
      operator: "-",
      left: { type: "Variable", name: "x" },
      right: { type: "Constant", value: 0 },
    };
    const program: JIRProgram = {
      instructions: [
        { type: "Assign", variable: "x", value: { type: "Constant", value: 9 } },
        binary,
        { type: "Return", value: { type: "Variable", name: "%t1" } },
      ],
    };
    const patch = patchFor(
      binary,
      {
        action: "replace_instruction",
        instruction_index: 1,
        expected_instruction: binary,
        replacement_instruction: {
          type: "Assign",
          variable: "%t1",
          value: { type: "Variable", name: "x" },
        },
      },
      "arithmetic_identity",
      "B1",
    );

    const result = applyOptimizationPatch(program, patch);

    expect(result.applied).toBe(true);
    expect(result.acceptance?.accepted).toBe(true);
  });

  it("rejects x + 0 because it changes negative-zero behavior", () => {
    const binary: Instruction = {
      type: "Binary",
      result: "%t1",
      operator: "+",
      left: { type: "Variable", name: "x" },
      right: { type: "Constant", value: 0 },
    };
    const program: JIRProgram = {
      instructions: [
        { type: "Assign", variable: "x", value: { type: "Constant", value: -0 } },
        binary,
        { type: "Return", value: { type: "Variable", name: "%t1" } },
      ],
    };
    const patch = patchFor(
      binary,
      {
        action: "replace_instruction",
        instruction_index: 1,
        expected_instruction: binary,
        replacement_instruction: {
          type: "Assign",
          variable: "%t1",
          value: { type: "Variable", name: "x" },
        },
      },
      "arithmetic_identity",
      "B1",
    );

    expect(applyOptimizationPatch(program, patch)).toMatchObject({
      applied: false,
      errors: [
        "Replacement is not an allowed arithmetic identity or may change signed-zero behavior.",
      ],
    });
  });

  it("removes an unused assignment", () => {
    const assignment: Instruction = {
      type: "Assign",
      variable: "unused",
      value: { type: "Constant", value: 7 },
    };
    const program: JIRProgram = {
      instructions: [
        assignment,
        { type: "Return", value: { type: "Constant", value: 4 } },
      ],
    };
    const patch = patchFor(
      assignment,
      {
        action: "remove_instruction",
        instruction_index: 0,
        expected_instruction: assignment,
      },
      "dead_assignment",
      "B1",
    );

    const result = applyOptimizationPatch(program, patch);

    expect(result.applied).toBe(true);
    expect(result.acceptance?.accepted).toBe(true);
    expect(result.candidate?.instructions).toEqual([program.instructions[1]]);
  });

  it("rejects stale preconditions", () => {
    const expected: Instruction = {
      type: "Assign",
      variable: "x",
      value: { type: "Constant", value: 1 },
    };
    const patch = patchFor(
      expected,
      {
        action: "replace_instruction",
        instruction_index: 0,
        expected_instruction: expected,
        replacement_instruction: {
          type: "Assign",
          variable: "x",
          value: { type: "Constant", value: 2 },
        },
      },
      "constant_folding",
    );

    expect(
      applyOptimizationPatch(
        { instructions: [{ ...expected, value: { type: "Constant", value: 3 } }] },
        patch,
      ),
    ).toMatchObject({ applied: false, errors: ["Precondition failed for instruction 0."] });
  });

  it("distinguishes positive and negative zero in patch preconditions", () => {
    const actual: Instruction = {
      type: "Binary",
      result: "%t1",
      operator: "+",
      left: { type: "Constant", value: 0 },
      right: { type: "Constant", value: -0 },
    };
    const staleExpected: Instruction = {
      ...actual,
      left: { type: "Constant", value: -0 },
    };
    const patch = patchFor(
      staleExpected,
      {
        action: "replace_instruction",
        instruction_index: 0,
        expected_instruction: staleExpected,
        replacement_instruction: {
          type: "Assign",
          variable: "%t1",
          value: { type: "Constant", value: -0 },
        },
      },
      "constant_folding",
    );

    expect(
      applyOptimizationPatch(
        {
          instructions: [
            actual,
            { type: "Return", value: { type: "Variable", name: "%t1" } },
          ],
        },
        patch,
      ),
    ).toMatchObject({
      applied: false,
      errors: ["Precondition failed for instruction 0."],
    });
  });

  it("rejects malformed or incomplete patches", () => {
    const result = applyOptimizationPatch({ instructions: [] }, {
      schema_version: "1.0",
      candidate_id: "invalid",
    });

    expect(result.applied).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it("rejects incorrect replacement values and used-variable removals", () => {
    const binary: Instruction = {
      type: "Binary",
      result: "%t1",
      operator: "+",
      left: { type: "Constant", value: 2 },
      right: { type: "Constant", value: 3 },
    };
    const fold = patchFor(
      binary,
      {
        action: "replace_instruction",
        instruction_index: 0,
        expected_instruction: binary,
        replacement_instruction: {
          type: "Assign",
          variable: "%t1",
          value: { type: "Constant", value: 6 },
        },
      },
      "constant_folding",
    );
    const assignment: Instruction = {
      type: "Assign",
      variable: "used",
      value: { type: "Constant", value: 1 },
    };
    const deadCode = patchFor(
      assignment,
      {
        action: "remove_instruction",
        instruction_index: 0,
        expected_instruction: assignment,
      },
      "dead_assignment",
    );

    expect(
      applyOptimizationPatch(
        { instructions: [binary, { type: "Return", value: { type: "Variable", name: "%t1" } }] },
        fold,
      ).applied,
    ).toBe(false);
    expect(
      applyOptimizationPatch(
        {
          instructions: [
            assignment,
            { type: "Return", value: { type: "Variable", name: "used" } },
          ],
        },
        deadCode,
      ),
    ).toMatchObject({
      applied: false,
      errors: ['Cannot remove assignment to "used" because the variable is used.'],
    });
  });
});
