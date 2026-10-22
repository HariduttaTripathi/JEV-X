
import type {
  Instruction,
  JIRProgram,
  Operand,
} from "./instruction.js";

export interface ExecutionResult {
  returned: boolean;
  value: number | undefined;
}

export function executeJIR(
  program: JIRProgram,
): ExecutionResult {
  const variables = new Map<string, number>();

  function evaluate(operand: Operand): number {
    if (operand.type === "Constant") {
      return operand.value;
    }

    const value = variables.get(operand.name);

    if (value === undefined) {
      throw new Error(
        `Variable '${operand.name}' is not defined`,
      );
    }

    return value;
  }

  for (const instruction of program.instructions) {
    const result = executeInstruction(instruction);

    if (result !== undefined) {
      return result;
    }
  }

  return {
    returned: false,
    value: undefined,
  };

  function executeInstruction(
    instruction: Instruction,
  ): ExecutionResult | undefined {
    if (instruction.type === "Assign") {
      variables.set(
        instruction.variable,
        evaluate(instruction.value),
      );
      return undefined;
    }

    if (instruction.type === "Return") {
      return {
        returned: true,
        value: evaluate(instruction.value),
      };
    }

    const left = evaluate(instruction.left);
    const right = evaluate(instruction.right);

    let value: number;

    switch (instruction.operator) {
      case "+":
        value = left + right;
        break;
      case "-":
        value = left - right;
        break;
      case "*":
        value = left * right;
        break;
      case "/":
        if (right === 0) {
          throw new Error("Division by zero");
        }
        value = left / right;
        break;
    }

    variables.set(instruction.result, value);
    return undefined;
  }
}
