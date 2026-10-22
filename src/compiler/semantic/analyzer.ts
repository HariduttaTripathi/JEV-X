
import type {
  Expression,
  Program,
  Statement,
} from "../parser/ast.js";

export function analyze(program: Program): void {
  const declaredVariables = new Set<string>();

  function analyzeExpression(expression: Expression): void {
    if (expression.type === "IntegerLiteral") {
      return;
    }

    if (expression.type === "Identifier") {
      if (!declaredVariables.has(expression.name)) {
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
  }

  function analyzeStatement(statement: Statement): void {
    if (statement.type === "VariableDeclaration") {
      if (declaredVariables.has(statement.name)) {
        throw new Error(
          `Variable '${statement.name}' is already declared`,
        );
      }

      analyzeExpression(statement.initializer);
      declaredVariables.add(statement.name);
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
