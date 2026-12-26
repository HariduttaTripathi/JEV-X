
import { describe, expect, it } from "vitest";
import { tokenize } from "../../src/compiler/lexer/lexer.js";
import { parse } from "../../src/compiler/parser/parser.js";
import { analyze } from "../../src/compiler/semantic/analyzer.js";

describe("JevLang semantic analyzer", () => {
  it("accepts a declared variable", () => {
    const program = parse(
      tokenize("let x = 10; return x;"),
    );

    expect(() => analyze(program)).not.toThrow();
  });

  it("rejects an undeclared variable", () => {
    const program = parse(tokenize("return y;"));

    expect(() => analyze(program)).toThrow(
      "Variable 'y' is not declared",
    );
  });

  it("rejects duplicate declarations", () => {
    const program = parse(
      tokenize("let x = 10; let x = 20;"),
    );

    expect(() => analyze(program)).toThrow(
      "Variable 'x' is already declared",
    );
  });

  it("rejects using a variable before declaration", () => {
    const program = parse(
      tokenize("let x = y + 1; let y = 10;"),
    );

    expect(() => analyze(program)).toThrow(
      "Variable 'y' is not declared",
    );
  });

  it("supports block scope and rejects undeclared assignments", () => {
    expect(() => analyze(parse(tokenize(
      "let x = 1; { let x = 2; x = 3; } x = 4;",
    )))).not.toThrow();

    expect(() => analyze(parse(tokenize("x = 1;")))).toThrow(
      "Variable 'x' is not declared",
    );
  });

  it("rejects duplicate declarations within the same block", () => {
    expect(() => analyze(parse(tokenize(
      "{ let x = 1; let x = 2; }",
    )))).toThrow("Variable 'x' is already declared");
  });
});
