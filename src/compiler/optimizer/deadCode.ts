import type {
  Instruction,
  JIRProgram,
  Operand,
} from "../jir/instruction.js";
import { analyzeLiveness } from "../cfg/dataFlow.js";
import { buildCFG } from "../cfg/cfg.js";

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
  instruction: Extract<Instruction, { type: "Binary" }>,
): boolean {
  if (
    instruction.left.type !== "Constant" ||
    instruction.right.type !== "Constant"
  ) {
    return true;
  }

  let value: number;
  switch (instruction.operator) {
    case "+":
      value = instruction.left.value + instruction.right.value;
      break;
    case "-":
      value = instruction.left.value - instruction.right.value;
      break;
    case "*":
      value = instruction.left.value * instruction.right.value;
      break;
    case "/":
      if (instruction.right.value === 0) {
        return true;
      }
      value = instruction.left.value / instruction.right.value;
      break;
  }

  return !Number.isFinite(value);
}

function addInstructionUses(
  liveVariables: Set<string>,
  instruction: Instruction,
): void {
  if (instruction.type === "Assign" || instruction.type === "Return") {
    addOperandUse(liveVariables, instruction.value);
  } else if (instruction.type === "Binary") {
    addOperandUse(liveVariables, instruction.left);
    addOperandUse(liveVariables, instruction.right);
  } else if (instruction.type === "Branch") {
    addOperandUse(liveVariables, instruction.condition.left);
    addOperandUse(liveVariables, instruction.condition.right);
  }
}

export function eliminateDeadCodeWithTrace(
  program: JIRProgram,
): DeadCodeEliminationResult {
  const graph = buildCFG(program.instructions);
  const { liveOut } = analyzeLiveness(graph);
  const reachable = new Set(graph.reachableBlockIds);
  const optimizedBlocks: Instruction[][] = [];
  let changed = false;

  for (const block of graph.blocks) {
    if (!reachable.has(block.id)) {
      optimizedBlocks.push(block.instructions);
      continue;
    }

    const liveVariables = new Set(liveOut.get(block.id));
    const kept: Instruction[] = [];

    for (const instruction of [...block.instructions].reverse()) {
      if (instruction.type === "Assign") {
        if (!liveVariables.has(instruction.variable)) {
          changed = true;
          continue;
        }
        liveVariables.delete(instruction.variable);
        addInstructionUses(liveVariables, instruction);
        kept.push(instruction);
        continue;
      }

      if (instruction.type === "Binary") {
        const resultIsLive = liveVariables.has(instruction.result);
        if (!resultIsLive && !mayHaveObservableFailure(instruction)) {
          changed = true;
          continue;
        }
        liveVariables.delete(instruction.result);
        addInstructionUses(liveVariables, instruction);
        kept.push(instruction);
        continue;
      }

      if (instruction.type === "Phi") {
        if (!liveVariables.has(instruction.result)) {
          changed = true;
          continue;
        }
        liveVariables.delete(instruction.result);
        kept.push(instruction);
        continue;
      }

      addInstructionUses(liveVariables, instruction);
      kept.push(instruction);
    }

    optimizedBlocks.push(kept.reverse());
  }

  const optimizedInstructions = optimizedBlocks.flat();
  return {
    program: { instructions: optimizedInstructions },
    appliedRules: changed ? ["dead-code-elimination"] : [],
  };
}

export function eliminateDeadCode(program: JIRProgram): JIRProgram {
  return eliminateDeadCodeWithTrace(program).program;
}
