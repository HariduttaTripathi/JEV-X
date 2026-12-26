
import type {
  ComparisonExpression,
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
  let labelCount = 0;
  let scopeCount = 0;
  const scopes: Array<Map<string, string>> = [new Map()];

  function createTemporary(): string {
    temporaryCount++;
    return `%t${temporaryCount}`;
  }

  function createLabel(prefix: string): string {
    labelCount++;
    return `${prefix}${labelCount}`;
  }

  function resolveVariable(name: string): string {
    for (let index = scopes.length - 1; index >= 0; index--) {
      const mapped = scopes[index]?.get(name);
      if (mapped) {
        return mapped;
      }
    }
    return name;
  }

  function declareVariable(name: string): string {
    scopeCount++;
    const mapped = scopes.length === 1
      ? name
      : `%scope${scopeCount}_${name}`;
    scopes.at(-1)?.set(name, mapped);
    return mapped;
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
        name: resolveVariable(expression.name),
      };
    }

    if (expression.type === "ComparisonExpression") {
      throw new Error(
        "A comparison expression can only be used as a control-flow condition.",
      );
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
      const variable = declareVariable(statement.name);

      instructions.push({
        type: "Assign",
        variable,
        value,
      });

      return;
    }

    if (statement.type === "AssignmentStatement") {
      const value = lowerExpression(statement.value);
      instructions.push({
        type: "Assign",
        variable: resolveVariable(statement.name),
        value,
      });
      return;
    }

    if (statement.type === "BlockStatement") {
      scopes.push(new Map());
      for (const child of statement.body) {
        lowerStatement(child);
      }
      scopes.pop();
      return;
    }

    if (statement.type === "IfStatement") {
      const thenLabel = createLabel("THEN");
      const endLabel = createLabel("END");
      const falseLabel = statement.elseBody
        ? createLabel("ELSE")
        : endLabel;

      instructions.push({
        type: "Branch",
        condition: lowerComparison(statement.condition),
        trueTarget: thenLabel,
        falseTarget: falseLabel,
      });

      instructions.push({ type: "Label", name: thenLabel });
      lowerStatement(statement.thenBody);
      if (!isTerminated()) {
        instructions.push({ type: "Jump", target: endLabel });
      }

      if (statement.elseBody) {
        instructions.push({ type: "Label", name: falseLabel });
        lowerStatement(statement.elseBody);
        if (
          statement.elseBody.type !== "IfStatement" &&
          !isTerminated()
        ) {
          instructions.push({ type: "Jump", target: endLabel });
        }
      }

      instructions.push({ type: "Label", name: endLabel });
      return;
    }

    if (statement.type === "WhileStatement") {
      const loopLabel = createLabel("LOOP");
      const bodyLabel = createLabel("BODY");
      const endLabel = createLabel("END");

      instructions.push({ type: "Label", name: loopLabel });
      instructions.push({
        type: "Branch",
        condition: lowerComparison(statement.condition),
        trueTarget: bodyLabel,
        falseTarget: endLabel,
      });
      instructions.push({ type: "Label", name: bodyLabel });
      lowerStatement(statement.body);
      if (!isTerminated()) {
        instructions.push({ type: "Jump", target: loopLabel });
      }
      instructions.push({ type: "Label", name: endLabel });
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

  function lowerComparison(
    expression: ComparisonExpression,
  ): import("./instruction.js").Comparison {
    const left = lowerExpression(expression.left);
    const right = lowerExpression(expression.right);
    return {
      operator: expression.operator,
      left,
      right,
    };
  }

  function isTerminated(): boolean {
    const last = instructions.at(-1);
    return (
      last?.type === "Return" ||
      last?.type === "Jump" ||
      last?.type === "Branch"
    );
  }

  for (const statement of program.body) {
    lowerStatement(statement);
  }

  return { instructions };
}
