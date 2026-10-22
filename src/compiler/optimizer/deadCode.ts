
import type {
  Instruction,
  JIRProgram,
  Operand,
} from "../jir/instruction.js";

export interface DeadCodeEliminationResult {
  program: JIRProgram;
  appliedRules: string[];
}

function addOperandUse(
  liveVariables: Set<string>,
  operand: Operand,
): void {
  if (operand.type === "Variable") {
    liveVariables.add(operand.name);
  }
}

function mayHaveObservableFailure(
  instruction: Instruction,
): boolean {
  if (instruction.type !== "Binary") {
    return false;
  }

  if (instruction.operator === "/") {
    return !(
      instruction.right.type === "Constant" &&
      instruction.right.value !== 0
    );
  }

  return false;
}

export function eliminateDeadCodeWithTrace(
  program: JIRProgram,
): DeadCodeEliminationResult {
  const instructions = program.instructions;

  const firstReturnIndex = instructions.findIndex(
    (instruction) => instruction.type === "Return",
  );

  const reachableInstructions =
    firstReturnIndex === -1
      ? instructions
      : instructions.slice(0, firstReturnIndex + 1);

  const liveVariables = new Set<string>();
  const keptInstructions: Instruction[] = [];

  for (let i = reachableInstructions.length - 1; i >= 0; i--) {
    const instruction = reachableInstructions[i];

    if (instruction.type === "Return") {
      addOperandUse(liveVariables, instruction.value);
      keptInstructions.push(instruction);
      continue;
    }

    if (instruction.type === "Assign") {
      const resultIsUsed = liveVariables.has(instruction.variable);

      if (!resultIsUsed) {
        continue;
      }

      liveVariables.delete(instruction.variable);
      addOperandUse(liveVariables, instruction.value);
      keptInstructions.push(instruction);
      continue;
    }

    if (instruction.type === "Binary") {
      const resultIsUsed = liveVariables.has(instruction.result);

      if (
        !resultIsUsed &&
        !mayHaveObservableFailure(instruction)
      ) {
        continue;
      }

      liveVariables.delete(instruction.result);
      addOperandUse(liveVariables, instruction.left);
      addOperandUse(liveVariables, instruction.right);
      keptInstructions.push(instruction);
    }
  }

  keptInstructions.reverse();

  const programAfterElimination: JIRProgram = {
    instructions: keptInstructions,
  };

  const instructionsRemoved =
    instructions.length - keptInstructions.length;

  return {
    program: programAfterElimination,
    appliedRules:
      instructionsRemoved > 0
        ? ["dead-code-elimination"]
        : [],
  };
}

// Preserve the original API for existing callers and tests.
export function eliminateDeadCode(
  program: JIRProgram,
): JIRProgram {
  return eliminateDeadCodeWithTrace(program).program;
}
