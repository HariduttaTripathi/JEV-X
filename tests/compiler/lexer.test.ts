
import { describe, expect, it } from "vitest";
import { tokenize } from "../../src/compiler/lexer/lexer.js";

describe("JevLang lexer", () => {
  it("recognizes a variable declaration", () => {
    const tokens = tokenize("let x = 10 + 20;");

    expect(tokens.map((token) => token.type)).toEqual([
      "LET",
      "IDENTIFIER",
      "EQUALS",
      "INTEGER",
      "PLUS",
      "INTEGER",
      "SEMICOLON",
      "EOF",
    ]);
  });

  it("recognizes the return keyword", () => {
    const tokens = tokenize("return x;");

    expect(tokens.map((token) => token.type)).toEqual([
      "RETURN",
      "IDENTIFIER",
      "SEMICOLON",
      "EOF",
    ]);
  });

  it("rejects an unsupported character", () => {
    expect(() => tokenize("let x = @;")).toThrow(
      /Unexpected character/,
    );
  });
});
