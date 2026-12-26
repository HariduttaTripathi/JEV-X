
import { describe, expect, it } from "vitest";

import type { JIRProgram } from "../../src/compiler/jir/instruction.js";
import { compile } from "../../src/compiler/compile.js";
import { lowerToJIR } from "../../src/compiler/jir/lower.js";
import { optimizeSource } from "../../src/compiler/optimizer/pipeline.js";
import { executeJIR } from "../../src/compiler/jir/interpreter.js";

describe("JEV-X JIR interpreter", () => {
  it("executes if/else assignments", () => {
    const jir = lowerToJIR(compile(
      "let x = 0; if (x < 1) { x = 7; } else { x = 9; } return x;",
    ));
    expect(executeJIR(jir)).toEqual({ returned: true, value: 7 });
  });

  it("executes while loops and assignments", () => {
    const jir = lowerToJIR(compile(
      "let x = 0; while (x < 3) { x = x + 1; } return x;",
    ));
    expect(executeJIR(jir)).toEqual({ returned: true, value: 3 });
  });

  it("uses block-scoped declarations without leaking shadowed names", () => {
    const jir = lowerToJIR(compile(
      "let x = 1; { let x = 4; x = 5; } return x;",
    ));
    expect(executeJIR(jir)).toEqual({ returned: true, value: 1 });
  });

  it("executes nested loops and nested conditionals", () => {
    const jir = lowerToJIR(compile(
      "let i = 0; let total = 0; while (i < 2) { let j = 0; while (j < 2) { if (j == 1) { total = total + 10; } else { total = total + 1; } j = j + 1; } i = i + 1; } return total;",
    ));
    expect(executeJIR(jir)).toEqual({ returned: true, value: 22 });
  });

  it("stops an infinite loop through the execution-step safeguard", () => {
    const jir = lowerToJIR(compile(
      "let x = 0; while (x == 0) { x = 0; } return x;",
    ));
    expect(() => executeJIR(jir)).toThrow(/100000 steps|infinite loop/i);
  });

  it("executes arithmetic expressions", () => {
    const ast = compile("let x = 10 + 20; return x;");
    const jir = lowerToJIR(ast);

    expect(executeJIR(jir)).toEqual({
      returned: true,
      value: 30,
    });
  });

  it("executes optimized JIR", () => {
    const result = optimizeSource(
      "let a = 5; let x = a + 0; return x;",
    );

    expect(executeJIR(result.original)).toEqual({
      returned: true,
      value: 5,
    });

    expect(executeJIR(result.optimized)).toEqual({
      returned: true,
      value: 5,
    });
  });

  it("handles multiplication precedence", () => {
    const ast = compile("let x = 2 + 3 * 4; return x;");
    const jir = lowerToJIR(ast);

    expect(executeJIR(jir)).toEqual({
      returned: true,
      value: 14,
    });
  });

  it("rejects division by zero", () => {
    const ast = compile("let x = 10 / 0; return x;");
    const jir = lowerToJIR(ast);

    expect(() => executeJIR(jir)).toThrow(
      "Division by zero",
    );
  });

  it("reports when a program does not return a value", () => {
    const ast = compile("let x = 10 + 20;");
    const jir = lowerToJIR(ast);

    expect(executeJIR(jir)).toEqual({
      returned: false,
      value: undefined,
    });
  });

  it("rejects an undefined variable", () => {
    const jir: JIRProgram = {
      instructions: [
        {
          type: "Return",
          value: {
            type: "Variable",
            name: "missing",
          },
        },
      ],
    };

    expect(() => executeJIR(jir)).toThrow(
      "Variable 'missing' is not defined",
    );
  });

  it("rejects arithmetic that produces a non-finite result", () => {
    const jir: JIRProgram = {
      instructions: [
        {
          type: "Binary",
          result: "%t1",
          operator: "*",
          left: {
            type: "Constant",
            value: 1e308,
          },
          right: {
            type: "Constant",
            value: 1e308,
          },
        },
        {
          type: "Return",
          value: {
            type: "Variable",
            name: "%t1",
          },
        },
      ],
    };

    expect(() => executeJIR(jir)).toThrow(
      "Arithmetic operation produced a non-finite result",
    );
  });

  // Control-flow tests

  it("executes a Jump instruction", () => {
    const jir: JIRProgram = {
      instructions: [
        {
          type: "Assign",
          variable: "result",
          value: { type: "Constant", value: 10 },
        },
        {
          type: "Jump",
          target: "END",
        },
        {
          type: "Assign",
          variable: "result",
          value: { type: "Constant", value: 99 },
        },
        {
          type: "Label",
          name: "END",
        },
        {
          type: "Return",
          value: { type: "Variable", name: "result" },
        },
      ],
    };

    expect(executeJIR(jir)).toEqual({
      returned: true,
      value: 10,
    });
  });

  it("executes the true target of a Branch instruction", () => {
    const jir: JIRProgram = {
      instructions: [
        {
          type: "Branch",
          condition: {
            operator: ">",
            left: { type: "Constant", value: 5 },
            right: { type: "Constant", value: 3 },
          },
          trueTarget: "TRUE_BLOCK",
          falseTarget: "FALSE_BLOCK",
        },
        {
          type: "Label",
          name: "TRUE_BLOCK",
        },
        {
          type: "Return",
          value: { type: "Constant", value: 1 },
        },
        {
          type: "Label",
          name: "FALSE_BLOCK",
        },
        {
          type: "Return",
          value: { type: "Constant", value: 0 },
        },
      ],
    };

    expect(executeJIR(jir)).toEqual({
      returned: true,
      value: 1,
    });
  });

  it("executes the false target of a Branch instruction", () => {
    const jir: JIRProgram = {
      instructions: [
        {
          type: "Branch",
          condition: {
            operator: "==",
            left: { type: "Constant", value: 5 },
            right: { type: "Constant", value: 3 },
          },
          trueTarget: "TRUE_BLOCK",
          falseTarget: "FALSE_BLOCK",
        },
        {
          type: "Label",
          name: "TRUE_BLOCK",
        },
        {
          type: "Return",
          value: { type: "Constant", value: 1 },
        },
        {
          type: "Label",
          name: "FALSE_BLOCK",
        },
        {
          type: "Return",
          value: { type: "Constant", value: 0 },
        },
      ],
    };

    expect(executeJIR(jir)).toEqual({
      returned: true,
      value: 0,
    });
  });

  it("executes a loop using Branch and Jump instructions", () => {
    const jir: JIRProgram = {
      instructions: [
        {
          type: "Assign",
          variable: "counter",
          value: { type: "Constant", value: 0 },
        },
        {
          type: "Label",
          name: "LOOP",
        },
        {
          type: "Binary",
          result: "%next",
          operator: "+",
          left: { type: "Variable", name: "counter" },
          right: { type: "Constant", value: 1 },
        },
        {
          type: "Assign",
          variable: "counter",
          value: { type: "Variable", name: "%next" },
        },
        {
          type: "Branch",
          condition: {
            operator: "<",
            left: { type: "Variable", name: "counter" },
            right: { type: "Constant", value: 3 },
          },
          trueTarget: "LOOP",
          falseTarget: "END",
        },
        {
          type: "Label",
          name: "END",
        },
        {
          type: "Return",
          value: { type: "Variable", name: "counter" },
        },
      ],
    };

    expect(executeJIR(jir)).toEqual({
      returned: true,
      value: 3,
    });
  });

  it("stops an infinite loop using the execution safety limit", () => {
    const jir: JIRProgram = {
      instructions: [
        {
          type: "Label",
          name: "INFINITE_LOOP",
        },
        {
          type: "Jump",
          target: "INFINITE_LOOP",
        },
      ],
    };

    expect(() => executeJIR(jir)).toThrow();
  });
});



