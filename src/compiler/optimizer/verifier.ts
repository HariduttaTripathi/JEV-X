
import type {
  Instruction,
  JIRProgram,
  Operand,
} from "../jir/instruction.js";

export interface VerificationResult {
  valid: boolean;
  errors: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function isOperand(value: unknown): value is Operand {
  if (!isRecord(value)) {
    return false;
  }

  if (value.type === "Constant") {
    return (
      typeof value.value === "number" &&
      Number.isFinite(value.value)
    );
  }

  if (value.type === "Variable") {
    return (
      typeof value.name === "string" &&
      value.name.trim().length > 0
    );
  }

  return false;
}

function isInstruction(value: unknown): value is Instruction {
  if (!isRecord(value)) {
    return false;
  }

  if (value.type === "Binary") {
    return (
      typeof value.result === "string" &&
      value.result.trim().length > 0 &&
      ["+", "-", "*", "/"].includes(String(value.operator)) &&
      isOperand(value.left) &&
      isOperand(value.right)
    );
  }

  if (value.type === "Assign") {
    return (
      typeof value.variable === "string" &&
      value.variable.trim().length > 0 &&
      isOperand(value.value)
    );
  }

  if (value.type === "Return") {
    return isOperand(value.value);
  }

  return false;
}

function getDefinedName(instruction: Instruction): string | null {
  if (instruction.type === "Binary") {
    return instruction.result;
  }

  if (instruction.type === "Assign") {
    return instruction.variable;
  }

  return null;
}

function getUsedOperands(instruction: Instruction): Operand[] {
  if (instruction.type === "Binary") {
    return [instruction.left, instruction.right];
  }

  if (instruction.type === "Assign") {
    return [instruction.value];
  }

  return [instruction.value];
}

export function verifyJIR(program: JIRProgram): VerificationResult {
  const errors: string[] = [];

  if (
    !isRecord(program) ||
    !Array.isArray(program.instructions)
  ) {
    return {
      valid: false,
      errors: ["Program must contain an instructions array."],
    };
  }

  const definedVariables = new Set<string>();
  let returnSeen = false;

  for (let i = 0; i < program.instructions.length; i++) {
    const rawInstruction: unknown = program.instructions[i];
    const instructionNumber = i + 1;

    if (!isInstruction(rawInstruction)) {
      errors.push(
        `Instruction ${instructionNumber} has an invalid structure.`,
      );
      continue;
    }

    if (returnSeen) {
      errors.push(
        `Instruction ${instructionNumber} appears after a Return instruction.`,
      );
      continue;
    }

    for (const operand of getUsedOperands(rawInstruction)) {
      if (
        operand.type === "Variable" &&
        !definedVariables.has(operand.name)
      ) {
        errors.push(
          `Instruction ${instructionNumber} uses undefined variable "${operand.name}".`,
        );
      }
    }

    const definedName = getDefinedName(rawInstruction);

    if (definedName !== null) {
      if (definedVariables.has(definedName)) {
        errors.push(
          `Instruction ${instructionNumber} defines "${definedName}" more than once.`,
        );
      } else {
        definedVariables.add(definedName);
      }
    }

    if (rawInstruction.type === "Return") {
      returnSeen = true;
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

