
import { describe, expect, it } from "vitest";
import { tokenize } from "../../src/compiler/lexer/lexer.js";
import { parse } from "../../src/compiler/parser/parser.js";
import { formatSourceDiagnostic } from "../../src/compiler/diagnostics/source.js";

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

  it("parses assignments, if/else, and while statements", () => {
    const ast = parse(tokenize(
      "let x = 0; if (x < 3) { x = x + 1; } else { x = 9; } while (x > 0) { x = x - 1; }",
    ));

    expect(ast.body.map(statement => statement.type)).toEqual([
      "VariableDeclaration",
      "IfStatement",
      "WhileStatement",
    ]);
    expect(ast.body[1]).toMatchObject({
      type: "IfStatement",
      condition: {
        type: "ComparisonExpression",
        operator: "<",
      },
      elseBody: { type: "BlockStatement" },
    });
  });

  it("parses nested conditionals and nested loops", () => {
    const ast = parse(tokenize(
      "let i = 0; while (i < 2) { let j = 0; while (j < 2) { if (j == 1) { j = 2; } else { j = j + 1; } } i = i + 1; }",
    ));

    expect(ast.body[1]?.type).toBe("WhileStatement");
  });

  it("rejects integer literals outside the safe range", () => {
    expect(() =>
      tokenize("let x = 9007199254740992;"),
    ).not.toThrow();
    expect(() =>
      parse(tokenize("let x = 9007199254740992;")),
    ).toThrow(/safe integer range/);
  });

  it("formats source diagnostics with line, column, and caret", () => {
    const diagnostic = formatSourceDiagnostic(
      "let x = 1;\nlet y 2;",
      new Error("Expected '=' after variable name at line 2, column 6"),
    );
    expect(diagnostic.line).toBe(2);
    expect(diagnostic.column).toBe(6);
    expect(diagnostic.sourceLine).toBe("let y 2;");
    expect(diagnostic.caret).toContain("^");
  });

  it("provides a non-enumerable program source span", () => {
    const ast = parse(tokenize("let x = 1;\nreturn x;"));
    expect(ast.sourceSpan).toEqual({
      startLine: 1,
      startColumn: 1,
      endLine: 2,
      endColumn: 10,
    });
  });

  it("provides hidden source spans on expression and statement nodes", () => {
    const ast = parse(tokenize("let x = 10 + 20;\nif (x > 10) { x = 1; }"));
    const declaration = ast.body[0];
    expect(declaration?.sourceSpan).toBeDefined();
    if (declaration?.type === "VariableDeclaration") {
      expect(declaration.initializer.sourceSpan).toBeDefined();
    }
    const ifStatement = ast.body[1];
    if (ifStatement?.type === "IfStatement") {
      expect(ifStatement.condition.sourceSpan).toBeDefined();
      expect(ifStatement.thenBody.sourceSpan).toBeDefined();
    }
    expect(JSON.stringify(ast)).not.toContain("sourceSpan");
  });
});

