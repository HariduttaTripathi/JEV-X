
import { describe, expect, it } from "vitest";
import { tokenize } from "../../src/compiler/lexer/lexer.js";

describe("JevLang lexer", () => {
  it("recognizes a variable declaration", () => {
    expect(tokenize("let x = 10 + 20;").map(t => t.type)).toEqual([
      "LET", "IDENTIFIER", "EQUALS", "INTEGER",
      "PLUS", "INTEGER", "SEMICOLON", "EOF",
    ]);
  });

  it("recognizes the return keyword", () => {
    expect(tokenize("return x;").map(t => t.type)).toEqual([
      "RETURN", "IDENTIFIER", "SEMICOLON", "EOF",
    ]);
  });

  it("recognizes if, else, and braces", () => {
    expect(
      tokenize("if (x > 5) { return x; } else { return 0; }")
        .map(t => t.type),
    ).toEqual([
      "IF", "LPAREN", "IDENTIFIER", "GREATER", "INTEGER",
      "RPAREN", "LBRACE", "RETURN", "IDENTIFIER", "SEMICOLON",
      "RBRACE", "ELSE", "LBRACE", "RETURN", "INTEGER",
      "SEMICOLON", "RBRACE", "EOF",
    ]);
  });

  it("recognizes two-character comparison operators", () => {
    expect(
      tokenize("x == 5; x != 4; x <= 3; x >= 2;")
        .filter(t => [
          "EQUAL_EQUAL", "BANG_EQUAL", "LESS_EQUAL", "GREATER_EQUAL",
        ].includes(t.type))
        .map(t => t.type),
    ).toEqual([
      "EQUAL_EQUAL", "BANG_EQUAL", "LESS_EQUAL", "GREATER_EQUAL",
    ]);
  });

  it("distinguishes assignment from equality", () => {
    expect(tokenize("x = 5; x == 5;")
      .filter(t => t.type === "EQUALS" || t.type === "EQUAL_EQUAL")
      .map(t => t.type)).toEqual(["EQUALS", "EQUAL_EQUAL"]);
  });

  it("recognizes while and control-flow delimiters", () => {
    expect(tokenize("while (x < 3) { x = x + 1; }").map(t => t.type))
      .toEqual([
        "WHILE", "LPAREN", "IDENTIFIER", "LESS", "INTEGER",
        "RPAREN", "LBRACE", "IDENTIFIER", "EQUALS", "IDENTIFIER",
        "PLUS", "INTEGER", "SEMICOLON", "RBRACE", "EOF",
      ]);
  });

  it("rejects an unsupported character", () => {
    expect(() => tokenize("let x = @;")).toThrow(/Unexpected character/);
  });
});

