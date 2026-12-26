
import type {
  Instruction,
  JIRProgram,
  Operand,
  Comparison,
} from "../jir/instruction.js";
import { validateSSA } from "../ssa/ssa.js";
import { analyzeUseDef } from "../cfg/useDef.js";

export interface VerificationResult {
  valid: boolean;
  errors: string[];
}

export interface VerificationOptions {
  allowMultipleDefinitions?: boolean;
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

function isComparison(value: unknown): value is Comparison {
  if (!isRecord(value)) {
    return false;
  }

  return (
    ["==", "!=", "<", ">", "<=", ">="].includes(
      String(value.operator),
    ) &&
    isOperand(value.left) &&
    isOperand(value.right)
  );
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

  if (value.type === "Label") {
    return (
      typeof value.name === "string" &&
      value.name.trim().length > 0
    );
  }

  if (value.type === "Jump") {
    return (
      typeof value.target === "string" &&
      value.target.trim().length > 0
    );
  }

  if (value.type === "Branch") {
    return (
      isComparison(value.condition) &&
      typeof value.trueTarget === "string" &&
      value.trueTarget.trim().length > 0 &&
      typeof value.falseTarget === "string" &&
      value.falseTarget.trim().length > 0
    );
  }

  if (value.type === "Phi") {
    return (
      typeof value.result === "string" &&
      value.result.trim().length > 0 &&
      Array.isArray(value.incoming) &&
      value.incoming.every(
        (incoming: unknown) =>
          isRecord(incoming) &&
          typeof incoming.blockId === "string" &&
          incoming.blockId.trim().length > 0 &&
          isOperand(incoming.value),
      )
    );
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

  if (instruction.type === "Phi") {
    return instruction.result;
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

  if (instruction.type === "Return") {
    return [instruction.value];
  }

  if (instruction.type === "Branch") {
    return [
      instruction.condition.left,
      instruction.condition.right,
    ];
  }

  if (instruction.type === "Phi") {
    // Phi operands are checked against their incoming CFG edges by validateSSA.
    return [];
  }

  return [];
}

export function verifyJIR(
  program: JIRProgram,
  options: VerificationOptions = {},
): VerificationResult {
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

  const instructions = program.instructions;
  const labels = new Set<string>();
  const definedVariables = new Set<string>();

  // Pass 1: Validate instruction structures and collect labels.
  for (let i = 0; i < instructions.length; i++) {
    const instruction: unknown = instructions[i];
    const number = i + 1;

    if (!isInstruction(instruction)) {
      errors.push(
        `Instruction ${number} has an invalid structure.`,
      );
      continue;
    }

    if (instruction.type === "Label") {
      if (labels.has(instruction.name)) {
        errors.push(
          `Instruction ${number} defines label "${instruction.name}" more than once.`,
        );
      } else {
        labels.add(instruction.name);
      }
    }
  }

  // Pass 2: Validate control-flow targets.
  for (let i = 0; i < instructions.length; i++) {
    const instruction: unknown = instructions[i];
    const number = i + 1;

    if (!isInstruction(instruction)) {
      continue;
    }

    if (instruction.type === "Jump") {
      if (!labels.has(instruction.target)) {
        errors.push(
          `Instruction ${number} references undefined label "${instruction.target}".`,
        );
      }
    }

    if (instruction.type === "Branch") {
      if (!labels.has(instruction.trueTarget)) {
        errors.push(
          `Instruction ${number} references undefined label "${instruction.trueTarget}".`,
        );
      }

      if (!labels.has(instruction.falseTarget)) {
        errors.push(
          `Instruction ${number} references undefined label "${instruction.falseTarget}".`,
        );
      }
    }
  }

  // Pass 3: Validate variable definitions and instruction ordering.
  let blockTerminated = false;

  for (let i = 0; i < instructions.length; i++) {
    const rawInstruction: unknown = instructions[i];
    const number = i + 1;

    if (!isInstruction(rawInstruction)) {
      continue;
    }

    // A label starts a new basic block.
    if (rawInstruction.type === "Label") {
      blockTerminated = false;
      continue;
    }

    if (blockTerminated) {
      errors.push(
        `Instruction ${number} appears after a Return instruction or another terminator without a Label.`,
      );
      continue;
    }

    // Validate all variables used by this instruction.
    for (const operand of getUsedOperands(rawInstruction)) {
      if (
        operand.type === "Variable" &&
        !definedVariables.has(operand.name) &&
        !options.allowMultipleDefinitions
      ) {
        errors.push(
          `Instruction ${number} uses undefined variable "${operand.name}".`,
        );
      }
    }

    // Validate variable definitions.
    const definedName = getDefinedName(rawInstruction);

    if (definedName !== null) {
      if (
        definedVariables.has(definedName) &&
        !options.allowMultipleDefinitions
      ) {
        errors.push(
          `Instruction ${number} defines "${definedName}" more than once.`,
        );
      } else {
        definedVariables.add(definedName);
      }
    }

    // These instructions terminate the current basic block.
    if (
      rawInstruction.type === "Return" ||
      rawInstruction.type === "Jump" ||
      rawInstruction.type === "Branch"
    ) {
      blockTerminated = true;
    }
  }

  if (
    instructions.every(isInstruction) &&
    instructions.some((instruction) => instruction.type === "Phi")
  ) {
    errors.push(...validateSSA(program));
  }

  if (options.allowMultipleDefinitions && instructions.every(isInstruction)) {
    const analysis = analyzeUseDef(program.instructions);
    for (const use of analysis.undefinedUses) {
      const location =
        use.predecessorBlockId
          ? `phi incoming in block "${use.blockId}" from "${use.predecessorBlockId}"`
          : `block "${use.blockId}"`;
      errors.push(
        `Instruction ${use.instructionIndex + 1} uses variable "${use.variable}" before it is definitely assigned in ${location}.`,
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
