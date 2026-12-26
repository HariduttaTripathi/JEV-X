
import { describe, expect, it } from "vitest";
import { compile } from "../../src/compiler/compile.js";
import { lowerToJIR } from "../../src/compiler/jir/lower.js";

describe("JEV-X JIR lowering", () => {
  it("converts arithmetic and return statements into JIR", () => {
    const ast = compile("let x = 10 + 20; return x;");
    const jir = lowerToJIR(ast);

    expect(jir.instructions).toEqual([
      {
        type: "Binary",
        result: "%t1",
        operator: "+",
        left: { type: "Constant", value: 10 },
        right: { type: "Constant", value: 20 },
      },
      {
        type: "Assign",
        variable: "x",
        value: { type: "Variable", name: "%t1" },
      },
      {
        type: "Return",
        value: { type: "Variable", name: "x" },
      },
    ]);
  });

  it("lowers if/else and assignments to CFG instructions", () => {
    const ast = compile(
      "let x = 0; if (x < 3) { x = 1; } else { x = 2; } return x;",
    );
    const jir = lowerToJIR(ast);

    expect(jir.instructions.some((instruction) => instruction.type === "Branch"))
      .toBe(true);
    expect(jir.instructions.some((instruction) => instruction.type === "Label"))
      .toBe(true);
    expect(jir.instructions.some((instruction) =>
      instruction.type === "Assign" &&
      instruction.variable === "x" &&
      instruction.value.type === "Constant",
    )).toBe(true);
  });

  it("lowers while loops to back-edge CFG instructions", () => {
    const ast = compile(
      "let x = 0; while (x < 3) { x = x + 1; } return x;",
    );
    const jir = lowerToJIR(ast);

    expect(jir.instructions.some((instruction) => instruction.type === "Branch"))
      .toBe(true);
    expect(jir.instructions.some((instruction) => instruction.type === "Jump"))
      .toBe(true);
  });
});
