
import type { Token, TokenType } from "./token.js";

const KEYWORDS: Record<string, TokenType> = {
  let: "LET",
  return: "RETURN",
  while: "WHILE",
  if: "IF",
  else: "ELSE",
};

const SYMBOLS: Record<string, TokenType> = {
  "=": "EQUALS",
  "+": "PLUS",
  "-": "MINUS",
  "*": "STAR",
  "/": "SLASH",
  ";": "SEMICOLON",
  "(": "LPAREN",
  ")": "RPAREN",
  "{": "LBRACE",
  "}": "RBRACE",
  "<": "LESS",
  ">": "GREATER",
};

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let position = 0;
  let line = 1;
  let column = 1;

  while (position < source.length) {
    const char = source[position]!;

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

      tokens.push({
        type: KEYWORDS[value] ?? "IDENTIFIER",
        value,
        line: tokenLine,
        column: tokenColumn,
      });
      continue;
    }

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

    const pair = char + (source[position + 1] ?? "");
    const twoCharacterOperators: Record<string, TokenType> = {
      "==": "EQUAL_EQUAL",
      "!=": "BANG_EQUAL",
      "<=": "LESS_EQUAL",
      ">=": "GREATER_EQUAL",
    };

    const pairType = twoCharacterOperators[pair];

    if (pairType !== undefined) {
      tokens.push({
        type: pairType,
        value: pair,
        line: tokenLine,
        column: tokenColumn,
      });
      position += 2;
      column += 2;
      continue;
    }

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




