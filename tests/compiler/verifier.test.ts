
import { describe, expect, it } from "vitest";
import { verifyJIR } from "../../src/compiler/optimizer/verifier.js";
import type { JIRProgram } from "../../src/compiler/jir/instruction.js";

describe("JIR verifier", () => {
  it("accepts a valid program", () => {
    const program: JIRProgram = {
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

    const result = verifyJIR(program);

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("rejects a variable used before definition", () => {
    const program: JIRProgram = {
      instructions: [
        {
          type: "Return",
          value: { type: "Variable", name: "missing" },
        },
      ],
    };

    const result = verifyJIR(program);

    expect(result.valid).toBe(false);
    expect(result.errors.join("\n")).toContain("undefined variable");
  });

  it("rejects duplicate variable definitions", () => {
    const program: JIRProgram = {
      instructions: [
        {
          type: "Assign",
          variable: "x",
          value: { type: "Constant", value: 1 },
        },
        {
          type: "Assign",
          variable: "x",
          value: { type: "Constant", value: 2 },
        },
        {
          type: "Return",
          value: { type: "Variable", name: "x" },
        },
      ],
    };

    const result = verifyJIR(program);

    expect(result.valid).toBe(false);
    expect(result.errors.join("\n")).toContain("more than once");
  });

  it("allows repeated definitions when validating mutable JIR", () => {
    const program: JIRProgram = {
      instructions: [
        { type: "Assign", variable: "x", value: { type: "Constant", value: 1 } },
        { type: "Assign", variable: "x", value: { type: "Constant", value: 2 } },
        { type: "Return", value: { type: "Variable", name: "x" } },
      ],
    };

    expect(verifyJIR(program, { allowMultipleDefinitions: true })).toEqual({
      valid: true,
      errors: [],
    });
  });

  it("rejects a mutable JIR use that is undefined on a CFG path", () => {
    const program: JIRProgram = {
      instructions: [
        {
          type: "Branch",
          condition: {
            operator: "==",
            left: { type: "Constant", value: 1 },
            right: { type: "Constant", value: 1 },
          },
          trueTarget: "ASSIGNED",
          falseTarget: "UNASSIGNED",
        },
        { type: "Label", name: "ASSIGNED" },
        { type: "Assign", variable: "x", value: { type: "Constant", value: 1 } },
        { type: "Jump", target: "MERGE" },
        { type: "Label", name: "UNASSIGNED" },
        { type: "Jump", target: "MERGE" },
        { type: "Label", name: "MERGE" },
        { type: "Return", value: { type: "Variable", name: "x" } },
      ],
    };

    const result = verifyJIR(program, { allowMultipleDefinitions: true });

    expect(result.valid).toBe(false);
    expect(result.errors.join("\n")).toContain(
      'uses variable "x" before it is definitely assigned',
    );
  });

  it("rejects unsupported operators", () => {
    const malformed = {
      instructions: [
        {
          type: "Binary",
          result: "%t1",
          operator: "%",
          left: { type: "Constant", value: 10 },
          right: { type: "Constant", value: 3 },
        },
        {
          type: "Return",
          value: { type: "Variable", name: "%t1" },
        },
      ],
    };

    const result = verifyJIR(malformed as JIRProgram);

    expect(result.valid).toBe(false);
    expect(result.errors.join("\n")).toContain("invalid structure");
  });

  it("rejects non-finite constants", () => {
    const malformed = {
      instructions: [
        {
          type: "Return",
          value: { type: "Constant", value: Infinity },
        },
      ],
    };

    const result = verifyJIR(malformed as JIRProgram);

    expect(result.valid).toBe(false);
  });

  it("rejects instructions after Return", () => {
    const program: JIRProgram = {
      instructions: [
        {
          type: "Return",
          value: { type: "Constant", value: 1 },
        },
        {
          type: "Assign",
          variable: "x",
          value: { type: "Constant", value: 2 },
        },
      ],
    };

    const result = verifyJIR(program);

    expect(result.valid).toBe(false);
    expect(result.errors.join("\n")).toContain("after a Return");
  });

  it("rejects a program without a valid instructions array", () => {
    const result = verifyJIR(null as unknown as JIRProgram);

    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  // New edge-case tests

  it("rejects a missing instructions property", () => {
    const malformed = {} as JIRProgram;

    const result = verifyJIR(malformed);

    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it("rejects an unknown instruction type", () => {
    const malformed = {
      instructions: [
        {
          type: "Jump",
          target: "block1",
        },
      ],
    } as unknown as JIRProgram;

    const result = verifyJIR(malformed);

    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it("rejects a malformed operand", () => {
    const malformed = {
      instructions: [
        {
          type: "Return",
          value: { type: "Unknown", value: 10 },
        },
      ],
    } as unknown as JIRProgram;

    const result = verifyJIR(malformed);

    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it("rejects a binary instruction with an undefined operand", () => {
    const malformed: JIRProgram = {
      instructions: [
        {
          type: "Binary",
          result: "%t1",
          operator: "+",
          left: { type: "Variable", name: "missing" },
          right: { type: "Constant", value: 1 },
        },
        {
          type: "Return",
          value: { type: "Variable", name: "%t1" },
        },
      ],
    };

    const result = verifyJIR(malformed);

    expect(result.valid).toBe(false);
    expect(result.errors.join("\n")).toContain("undefined variable");
  });

  it("rejects NaN as a constant", () => {
    const malformed: JIRProgram = {
      instructions: [
        {
          type: "Return",
          value: { type: "Constant", value: NaN },
        },
      ],
    };

    const result = verifyJIR(malformed);

    expect(result.valid).toBe(false);
  });
});
