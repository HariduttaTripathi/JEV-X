
import { describe, expect, it } from "vitest";
import { compile } from "../../src/compiler/compile.js";
import { lowerToJIR } from "../../src/compiler/jir/lower.js";
import { optimizeSource } from "../../src/compiler/optimizer/pipeline.js";
import { executeJIR } from "../../src/compiler/jir/interpreter.js";

describe("JEV-X JIR interpreter", () => {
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

    expect(executeJIR(jir).value).toBe(14);
  });

  it("rejects division by zero", () => {
    const ast = compile("let x = 10 / 0; return x;");
    const jir = lowerToJIR(ast);

    expect(() => executeJIR(jir)).toThrow(
      "Division by zero",
    );
  });
});
