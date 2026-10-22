
import { describe, expect, it } from "vitest";
import { tokenize } from "../../src/compiler/lexer/lexer.js";
import { parse } from "../../src/compiler/parser/parser.js";

describe("JevLang parser", () => {
  it("parses a variable declaration with addition", () => {
    const ast = parse(tokenize("let x = 10 + 20;"));

    expect(ast.body).toEqual([
      {
        type: "VariableDeclaration",
        name: "x",
        initializer: {
          type: "BinaryExpression",
          operator: "+",
          left: { type: "IntegerLiteral", value: 10 },
          right: { type: "IntegerLiteral", value: 20 },
        },
      },
    ]);
  });

  it("parses a return statement", () => {
    const ast = parse(tokenize("return x;"));

    expect(ast.body).toEqual([
      {
        type: "ReturnStatement",
        argument: { type: "Identifier", name: "x" },
      },
    ]);
  });

  it("rejects a missing equals sign", () => {
    expect(() => parse(tokenize("let x 10;"))).toThrow(
      /Expected '=' after variable name/,
    );
  });

  it("parses parentheses with correct precedence", () => {
    const ast = parse(
      tokenize("let x = (10 + 20) * 2;"),
    );

    expect(ast.body).toEqual([
      {
        type: "VariableDeclaration",
        name: "x",
        initializer: {
          type: "BinaryExpression",
          operator: "*",
          left: {
            type: "BinaryExpression",
            operator: "+",
            left: { type: "IntegerLiteral", value: 10 },
            right: { type: "IntegerLiteral", value: 20 },
          },
          right: { type: "IntegerLiteral", value: 2 },
        },
      },
    ]);
  });
});

