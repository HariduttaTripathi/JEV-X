
import type {
  Expression,
  Program,
  Statement,
} from "../parser/ast.js";

export function analyze(program: Program): void {
  const scopes: Array<Set<string>> = [new Set()];

  function isDeclared(name: string): boolean {
    return scopes.some((scope) => scope.has(name));
  }

  function declare(name: string): void {
    const current = scopes.at(-1)!;
    if (current.has(name)) {
      throw new Error(`Variable '${name}' is already declared`);
    }
    current.add(name);
  }

  function analyzeExpression(expression: Expression): void {
    if (expression.type === "IntegerLiteral") {
      return;
    }

    if (expression.type === "Identifier") {
      if (!isDeclared(expression.name)) {
        throw new Error(
          `Variable '${expression.name}' is not declared`,
        );
      }

      return;
    }

    if (expression.type === "BinaryExpression") {
      analyzeExpression(expression.left);
      analyzeExpression(expression.right);
    }

    if (expression.type === "ComparisonExpression") {
      analyzeExpression(expression.left);
      analyzeExpression(expression.right);
    }
  }

  function analyzeStatement(statement: Statement): void {
    if (statement.type === "VariableDeclaration") {
      const current = scopes.at(-1)!;
      if (current.has(statement.name)) {
        throw new Error(`Variable '${statement.name}' is already declared`);
      }
      analyzeExpression(statement.initializer);
      declare(statement.name);
      return;
    }

    if (statement.type === "AssignmentStatement") {
      if (!isDeclared(statement.name)) {
        throw new Error(`Variable '${statement.name}' is not declared`);
      }
      analyzeExpression(statement.value);
      return;
    }

    if (statement.type === "BlockStatement") {
      scopes.push(new Set());
      for (const child of statement.body) {
        analyzeStatement(child);
      }
      scopes.pop();
      return;
    }

    if (statement.type === "IfStatement") {
      analyzeExpression(statement.condition);
      analyzeStatement(statement.thenBody);
      if (statement.elseBody) {
        analyzeStatement(statement.elseBody);
      }
      return;
    }

    if (statement.type === "WhileStatement") {
      analyzeExpression(statement.condition);
      analyzeStatement(statement.body);
      return;
    }

    if (statement.type === "ReturnStatement") {
      analyzeExpression(statement.argument);
    }
  }

  for (const statement of program.body) {
    analyzeStatement(statement);
  }
}
