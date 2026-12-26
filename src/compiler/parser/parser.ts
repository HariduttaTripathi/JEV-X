
import type { Token } from "../lexer/token.js";
import type {
  Expression,
  Program,
  Statement,
  SourceSpan,
} from "./ast.js";

function attachSpan<T extends object>(
  node: T,
  start: Token,
  end: Token,
): T & { sourceSpan: SourceSpan } {
  Object.defineProperty(node, "sourceSpan", {
    value: {
      startLine: start.line,
      startColumn: start.column,
      endLine: end.line,
      endColumn: end.column,
    },
    enumerable: false,
    configurable: true,
  });
  return node as T & { sourceSpan: SourceSpan };
}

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
      const value = Number(token.value);
      if (!Number.isSafeInteger(value)) {
        throw new Error(
          `Integer literal '${token.value}' is outside the safe integer range at line ${token.line}, column ${token.column}`,
        );
      }

      return attachSpan({
        type: "IntegerLiteral",
        value,
      } as Expression, token, token);
    }

    if (token.type === "IDENTIFIER") {
      advance();

      return attachSpan({
        type: "Identifier",
        name: token.value,
      } as Expression, token, token);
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
      const operatorToken = advance();
      const operator = operatorToken.value as "*" | "/";
      const right = parsePrimary();
      expression = attachSpan({
        type: "BinaryExpression",
        operator,
        left: expression,
        right,
      } as Expression, operatorToken, peek());
    }

    return expression;
  }

  function parseExpression(): Expression {
    const left = parseArithmeticExpression();
    const comparison = peek();

    if (
      comparison.type === "EQUAL_EQUAL" ||
      comparison.type === "BANG_EQUAL" ||
      comparison.type === "LESS" ||
      comparison.type === "LESS_EQUAL" ||
      comparison.type === "GREATER" ||
      comparison.type === "GREATER_EQUAL"
    ) {
      advance();
      const operators: Record<string, "<" | ">" | "<=" | ">=" | "==" | "!="> = {
        EQUAL_EQUAL: "==",
        BANG_EQUAL: "!=",
        LESS: "<",
        LESS_EQUAL: "<=",
        GREATER: ">",
        GREATER_EQUAL: ">=",
      };
      const right = parseArithmeticExpression();
      return attachSpan({
        type: "ComparisonExpression",
        operator: operators[comparison.type]!,
        left,
        right,
      } as Expression, comparison, peek());
    }

    return left;
  }

  function parseArithmeticExpression(): Expression {
    let expression = parseMultiplication();

    while (
      peek().type === "PLUS" ||
      peek().type === "MINUS"
    ) {
      const operatorToken = advance();
      const operator = operatorToken.value as "+" | "-";
      const right = parseMultiplication();
      expression = attachSpan({
        type: "BinaryExpression",
        operator,
        left: expression,
        right,
      } as Expression, operatorToken, peek());
    }

    return expression;
  }

  function parseStatement(): Statement {
    if (peek().type === "LET") {
      const start = advance();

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

      return attachSpan({
        type: "VariableDeclaration",
        name,
        initializer,
      } as Statement, start, peek());
    }

    if (peek().type === "IF") {
      const start = advance();
      consume("LPAREN", "Expected '(' after 'if'");
      const condition = parseExpression();
      if (condition.type !== "ComparisonExpression") {
        throw new Error(
          "Expected a comparison expression as the condition for 'if'",
        );
      }
      consume("RPAREN", "Expected ')' after if condition");
      consume("LBRACE", "Expected '{' after if condition");
      const thenBody = parseBlock();

      if (peek().type === "ELSE") {
        advance();
        if (peek().type === "IF") {
          return attachSpan({
            type: "IfStatement",
            condition,
            thenBody,
            elseBody: parseStatement() as import("./ast.js").IfStatement,
          } as Statement, start, peek());
        }
        consume("LBRACE", "Expected '{' after 'else'");
        return attachSpan({
          type: "IfStatement",
          condition,
          thenBody,
          elseBody: parseBlock(),
        } as Statement, start, peek());
      }

      return attachSpan({
        type: "IfStatement",
        condition,
        thenBody,
      } as Statement, start, peek());
    }

    if (peek().type === "WHILE") {
      const start = advance();
      consume("LPAREN", "Expected '(' after 'while'");
      const condition = parseExpression();
      if (condition.type !== "ComparisonExpression") {
        throw new Error(
          "Expected a comparison expression as the condition for 'while'",
        );
      }
      consume("RPAREN", "Expected ')' after while condition");
      consume("LBRACE", "Expected '{' after while condition");
      return attachSpan({
        type: "WhileStatement",
        condition,
        body: parseBlock(),
      } as Statement, start, peek());
    }

    if (peek().type === "LBRACE") {
      const start = advance();
      const block = parseBlock();
      return attachSpan(block, start, peek());
    }

    if (peek().type === "RETURN") {
      const start = advance();

      const argument = parseExpression();

      consume(
        "SEMICOLON",
        "Expected ';' after return statement",
      );

      return attachSpan({
        type: "ReturnStatement",
        argument,
      } as Statement, start, peek());
    }

    if (peek().type === "IDENTIFIER") {
      const start = advance();
      const name = start.value;
      consume("EQUALS", "Expected '=' after assignment target");
      const value = parseExpression();
      consume("SEMICOLON", "Expected ';' after assignment");
      return attachSpan({
        type: "AssignmentStatement",
        name,
        value,
      } as Statement, start, peek());
    }

    const token = peek();

    throw new Error(
      `Unexpected token '${token.value}' at line ${token.line}, column ${token.column}`,
    );
  }

  function parseBlock(): import("./ast.js").BlockStatement {
    const start = peek();
    const body: Statement[] = [];
    while (peek().type !== "RBRACE" && peek().type !== "EOF") {
      body.push(parseStatement());
    }
    if (peek().type !== "RBRACE") {
      throw new Error(
        `Expected '}' to close block at line ${peek().line}, column ${peek().column}`,
      );
    }
    advance();
    const end = peek();
    return attachSpan({
      type: "BlockStatement",
      body,
    } as import("./ast.js").BlockStatement, start, end);
  }

  const body: Statement[] = [];

  while (peek().type !== "EOF") {
    body.push(parseStatement());
  }

  const program: Program = {
    type: "Program",
    body,
  };
  Object.defineProperty(program, "sourceSpan", {
    value: {
      startLine: 1,
      startColumn: 1,
      endLine: peek().line,
      endColumn: peek().column,
    },
    enumerable: false,
  });
  return program;
}


