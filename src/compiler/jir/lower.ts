
import type {
  Expression,
  Program,
  Statement,
} from "../parser/ast.js";

import type {
  Instruction,
  JIRProgram,
  Operand,
} from "./instruction.js";

export function lowerToJIR(program: Program): JIRProgram {
  const instructions: Instruction[] = [];
  let temporaryCount = 0;

  function createTemporary(): string {
    temporaryCount++;
    return `%t${temporaryCount}`;
  }

  function lowerExpression(expression: Expression): Operand {
    if (expression.type === "IntegerLiteral") {
      return {
        type: "Constant",
        value: expression.value,
      };
    }

    if (expression.type === "Identifier") {
      return {
        type: "Variable",
        name: expression.name,
      };
    }

    const left = lowerExpression(expression.left);
    const right = lowerExpression(expression.right);
    const result = createTemporary();

    instructions.push({
      type: "Binary",
      result,
      operator: expression.operator,
      left,
      right,
    });

    return {
      type: "Variable",
      name: result,
    };
  }

  function lowerStatement(statement: Statement): void {
    if (statement.type === "VariableDeclaration") {
      const value = lowerExpression(statement.initializer);

      instructions.push({
        type: "Assign",
        variable: statement.name,
        value,
      });

      return;
    }

    if (statement.type === "ReturnStatement") {
      const value = lowerExpression(statement.argument);

      instructions.push({
        type: "Return",
        value,
      });
    }
  }

  for (const statement of program.body) {
    lowerStatement(statement);
  }

  return { instructions };
}
