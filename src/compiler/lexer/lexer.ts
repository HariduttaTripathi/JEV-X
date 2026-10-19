
import type { Token, TokenType } from "./token.js";

const KEYWORDS: Record<string, TokenType> = {
  let: "LET",
  return: "RETURN",
};

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];

  let position = 0;
  let line = 1;
  let column = 1;

  while (position < source.length) {
    const char = source[position]!;

    // Ignore whitespace.
    if (/\s/.test(char)) {
      if (char === "\n") {
        line++;
        column = 1;
      } else {
        column++;
      }

      position++;
      continue;
    }

    const tokenLine = line;
    const tokenColumn = column;

    // Read identifiers and keywords.
    if (/[a-zA-Z_]/.test(char)) {
      const start = position;

      while (
        position < source.length &&
        /[a-zA-Z0-9_]/.test(source[position]!)
      ) {
        position++;
        column++;
      }

      const value = source.slice(start, position);
      const type = KEYWORDS[value] ?? "IDENTIFIER";

      tokens.push({
        type,
        value,
        line: tokenLine,
        column: tokenColumn,
      });

      continue;
    }

    // Read integer literals.
    if (/[0-9]/.test(char)) {
      const start = position;

      while (
        position < source.length &&
        /[0-9]/.test(source[position]!)
      ) {
        position++;
        column++;
      }

      tokens.push({
        type: "INTEGER",
        value: source.slice(start, position),
        line: tokenLine,
        column: tokenColumn,
      });

      continue;
    }

    // Recognize single-character symbols.
    const SYMBOLS: Record<string, TokenType> = {
      "=": "EQUALS",
      "+": "PLUS",
      "-": "MINUS",
      "*": "STAR",
      "/": "SLASH",
      ";": "SEMICOLON",
    };

    const type = SYMBOLS[char];

    if (type !== undefined) {
      tokens.push({
        type,
        value: char,
        line: tokenLine,
        column: tokenColumn,
      });

      position++;
      column++;
      continue;
    }

    throw new Error(
      `Unexpected character '${char}' at line ${line}, column ${column}`,
    );
  }

  tokens.push({
    type: "EOF",
    value: "",
    line,
    column,
  });

  return tokens;
}
