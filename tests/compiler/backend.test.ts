import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

import { generateJavaScript } from "../../src/compiler/backend/javascript.js";
import { executeJIR } from "../../src/compiler/jir/interpreter.js";
import type { JIRProgram } from "../../src/compiler/jir/instruction.js";

describe("JavaScript backend", () => {
  it("generates arithmetic, assignment, and return behavior", () => {
    const program: JIRProgram = {
      instructions: [
        {
          type: "Binary",
          result: "%temporary",
          operator: "*",
          left: { type: "Constant", value: 6 },
          right: { type: "Constant", value: 7 },
        },
        {
          type: "Assign",
          variable: "answer",
          value: { type: "Variable", name: "%temporary" },
        },
        { type: "Return", value: { type: "Variable", name: "answer" } },
      ],
    };

    expect(runInNewContext(generateJavaScript(program))).toEqual(
      executeJIR(program),
    );
  });

  it("preserves conditional and loop control flow with SSA phi nodes", () => {
    const program: JIRProgram = {
      instructions: [
        { type: "Assign", variable: "i#1", value: { type: "Constant", value: 0 } },
        { type: "Jump", target: "LOOP" },
        { type: "Label", name: "LOOP" },
        {
          type: "Phi",
          result: "i#2",
          incoming: [
            { blockId: "B1", value: { type: "Variable", name: "i#1" } },
            { blockId: "B3", value: { type: "Variable", name: "i#3" } },
          ],
        },
        {
          type: "Branch",
          condition: {
            operator: "<",
            left: { type: "Variable", name: "i#2" },
            right: { type: "Constant", value: 3 },
          },
          trueTarget: "BODY",
          falseTarget: "EXIT",
        },
        { type: "Label", name: "BODY" },
        {
          type: "Binary",
          result: "i#3",
          operator: "+",
          left: { type: "Variable", name: "i#2" },
          right: { type: "Constant", value: 1 },
        },
        { type: "Jump", target: "LOOP" },
        { type: "Label", name: "EXIT" },
        { type: "Return", value: { type: "Variable", name: "i#2" } },
      ],
    };

    expect(runInNewContext(generateJavaScript(program))).toEqual(
      executeJIR(program),
    );
  });

  it("supports mutable-variable loops in non-SSA JIR", () => {
    const program: JIRProgram = {
      instructions: [
        { type: "Assign", variable: "i", value: { type: "Constant", value: 0 } },
        { type: "Label", name: "LOOP" },
        {
          type: "Branch",
          condition: {
            operator: "<",
            left: { type: "Variable", name: "i" },
            right: { type: "Constant", value: 3 },
          },
          trueTarget: "BODY",
          falseTarget: "EXIT",
        },
        { type: "Label", name: "BODY" },
        {
          type: "Binary",
          result: "i",
          operator: "+",
          left: { type: "Variable", name: "i" },
          right: { type: "Constant", value: 1 },
        },
        { type: "Jump", target: "LOOP" },
        { type: "Label", name: "EXIT" },
        { type: "Return", value: { type: "Variable", name: "i" } },
      ],
    };

    expect(runInNewContext(generateJavaScript(program))).toEqual(
      executeJIR(program),
    );
  });

  it("escapes arbitrary JIR variable names as data", () => {
    const variable = 'x"); throw new Error("unexpected"); //';
    const program: JIRProgram = {
      instructions: [
        {
          type: "Assign",
          variable,
          value: { type: "Constant", value: 9 },
        },
        { type: "Return", value: { type: "Variable", name: variable } },
      ],
    };

    expect(runInNewContext(generateJavaScript(program))).toEqual(
      executeJIR(program),
    );
  });

  it("rejects malformed control flow instead of emitting runnable code", () => {
    const invalid: JIRProgram = {
      instructions: [{ type: "Jump", target: "MISSING" }],
    };

    expect(() => generateJavaScript(invalid)).toThrow(
      "Cannot generate JavaScript from invalid JIR",
    );
  });
});
