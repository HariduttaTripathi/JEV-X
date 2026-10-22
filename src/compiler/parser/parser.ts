
import type { Token } from "../lexer/token.js";
import type {
  Expression,
  Program,
  Statement,
} from "./ast.js";

export function parse(tokens: Token[]): Program {
  let current = 0;

  function peek(): Token {
    return tokens[current]!;
  }

  function advance(): Token {
    const token = peek();

    if (token.type !== "EOF") {
      current++;
    }

    return token;
  }

  function consume(
    type: Token["type"],
    message: string,
  ): Token {
    if (peek().type !== type) {
      throw new Error(
        `${message} at line ${peek().line}, column ${peek().column}`,
      );
    }

    return advance();
  }

  function parsePrimary(): Expression {
    const token = peek();

    if (token.type === "INTEGER") {
      advance();

      return {
        type: "IntegerLiteral",
        value: Number(token.value),
      };
    }

    if (token.type === "IDENTIFIER") {
      advance();

      return {
        type: "Identifier",
        name: token.value,
      };
    }

    // NEW: Support expressions inside parentheses.
    if (token.type === "LPAREN") {
      advance();

      const expression = parseExpression();

      consume(
        "RPAREN",
        "Expected ')' after expression",
      );

      return expression;
    }

    throw new Error(
      `Expected a number, identifier, or '(' at line ${token.line}, column ${token.column}`,
    );
  }

  function parseMultiplication(): Expression {
    let expression = parsePrimary();

    while (
      peek().type === "STAR" ||
      peek().type === "SLASH"
    ) {
      const operator = advance().value as "*" | "/";

      expression = {
        type: "BinaryExpression",
        operator,
        left: expression,
        right: parsePrimary(),
      };
    }

    return expression;
  }

  function parseExpression(): Expression {
    let expression = parseMultiplication();

    while (
      peek().type === "PLUS" ||
      peek().type === "MINUS"
    ) {
      const operator = advance().value as "+" | "-";

      expression = {
        type: "BinaryExpression",
        operator,
        left: expression,
        right: parseMultiplication(),
      };
    }

    return expression;
  }

  function parseStatement(): Statement {
    if (peek().type === "LET") {
      advance();

      const name = consume(
        "IDENTIFIER",
        "Expected a variable name after 'let'",
      ).value;

      consume(
        "EQUALS",
        "Expected '=' after variable name",
      );

      const initializer = parseExpression();

      consume(
        "SEMICOLON",
        "Expected ';' after variable declaration",
      );

      return {
        type: "VariableDeclaration",
        name,
        initializer,
      };
    }

    if (peek().type === "RETURN") {
      advance();

      const argument = parseExpression();

      consume(
        "SEMICOLON",
        "Expected ';' after return statement",
      );

      return {
        type: "ReturnStatement",
        argument,
      };
    }

    const token = peek();

    throw new Error(
      `Unexpected token '${token.value}' at line ${token.line}, column ${token.column}`,
    );
  }

  const body: Statement[] = [];

  while (peek().type !== "EOF") {
    body.push(parseStatement());
  }

  return {
    type: "Program",
    body,
  };
}


