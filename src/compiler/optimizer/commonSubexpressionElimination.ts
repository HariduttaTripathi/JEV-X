import type { Instruction, Operand } from "../jir/instruction.js";

export interface CommonSubexpressionEliminationResult {
  instructions: Instruction[];
  appliedRules: string[];
}

function expressionKey(
  operator: "+" | "-" | "*" | "/",
  left: Operand,
  right: Operand,
): string {
  const operandKey = (operand: Operand): [string, string | number] =>
    operand.type === "Variable"
      ? ["Variable", operand.name]
      : ["Constant", operand.value];
  return JSON.stringify([operator, operandKey(left), operandKey(right)]);
}

function expressionVariables(
  left: Operand,
  right: Operand,
): Set<string> {
  const variables = new Set<string>();
  if (left.type === "Variable") {
    variables.add(left.name);
  }
  if (right.type === "Variable") {
    variables.add(right.name);
  }
  return variables;
}

export function eliminateCommonSubexpressions(
  instructions: Instruction[],
): CommonSubexpressionEliminationResult {
  const available = new Map<
    string,
    { result: string; variables: Set<string> }
  >();
  const optimized: Instruction[] = [];
  let changed = false;

  const invalidate = (variable: string): void => {
    for (const [key, expression] of available) {
      if (expression.result === variable || expression.variables.has(variable)) {
        available.delete(key);
      }
    }
  };

  for (const instruction of instructions) {
    if (instruction.type === "Label") {
      available.clear();
      optimized.push(instruction);
      continue;
    }

    if (
      instruction.type === "Jump" ||
      instruction.type === "Branch" ||
      instruction.type === "Return" ||
      instruction.type === "Phi"
    ) {
      optimized.push(instruction);
      available.clear();
      continue;
    }

    if (instruction.type === "Assign") {
      optimized.push(instruction);
      invalidate(instruction.variable);
      continue;
    }

    const key = expressionKey(
      instruction.operator,
      instruction.left,
      instruction.right,
    );
    const previousExpression = available.get(key);
    if (previousExpression) {
      optimized.push({
        type: "Assign",
        variable: instruction.result,
        value: {
          type: "Variable",
          name: previousExpression.result,
        },
      });
      changed = true;
    } else {
      optimized.push(instruction);
    }

    invalidate(instruction.result);
    const resultIsAnOperand =
      (instruction.left.type === "Variable" &&
        instruction.left.name === instruction.result) ||
      (instruction.right.type === "Variable" &&
        instruction.right.name === instruction.result);
    if (!previousExpression && !resultIsAnOperand) {
      available.set(key, {
        result: instruction.result,
        variables: expressionVariables(instruction.left, instruction.right),
      });
    }
  }

  return {
    instructions: optimized,
    appliedRules: changed ? ["common-subexpression-elimination"] : [],
  };
}
