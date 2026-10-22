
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
});
