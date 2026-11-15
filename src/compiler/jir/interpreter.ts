
import type {
  Instruction,
  JIRProgram,
  Operand,
  Comparison,
} from "./instruction.js";
import { createBasicBlocks } from "../cfg/basicBlock.js";

export interface ExecutionResult {
  returned: boolean;
  value: number | undefined;
}

export const MAX_EXECUTION_STEPS = 100_000;

export function executeJIR(program: JIRProgram): ExecutionResult {
  const variables = new Map<string, number>();
  const instructions = program.instructions;
  const labels = new Map<string, number>();
  const blockByInstruction = new Map<number, string>();
  let instructionIndex = 0;

  for (const block of createBasicBlocks(instructions)) {
    for (const instruction of block.instructions) {
      blockByInstruction.set(instructionIndex, block.id);
      instructionIndex++;
    }
  }

  // Build a map of label names to instruction positions.
  for (let i = 0; i < instructions.length; i++) {
    const instruction = instructions[i];

    if (instruction?.type === "Label") {
      if (labels.has(instruction.name)) {
        throw new Error(`Duplicate label '${instruction.name}'`);
      }

      labels.set(instruction.name, i);
    }
  }

  function evaluate(operand: Operand): number {
    if (operand.type === "Constant") {
      return operand.value;
    }

    const value = variables.get(operand.name);

    if (value === undefined) {
      throw new Error(`Variable '${operand.name}' is not defined`);
    }

    return value;
  }

  function evaluateComparison(comparison: Comparison): boolean {
    const left = evaluate(comparison.left);
    const right = evaluate(comparison.right);

    switch (comparison.operator) {
      case "==":
        return left === right;
      case "!=":
        return left !== right;
      case "<":
        return left < right;
      case ">":
        return left > right;
      case "<=":
        return left <= right;
      case ">=":
        return left >= right;
    }
  }

  function findLabel(target: string): number {
    const position = labels.get(target);

    if (position === undefined) {
      throw new Error(`Label '${target}' is not defined`);
    }

    return position;
  }

  let programCounter = 0;
  let steps = 0;
  let currentBlockId: string | null = null;
  let predecessorBlockId: string | null = null;
  let hasPendingTransfer = false;

  while (programCounter < instructions.length) {
    steps++;

    if (steps > MAX_EXECUTION_STEPS) {
      throw new Error(
        `Execution stopped after ${MAX_EXECUTION_STEPS} steps. Possible infinite loop.`,
      );
    }

    const instruction = instructions[programCounter];

    if (!instruction) {
      break;
    }

    const executingBlockId = blockByInstruction.get(programCounter) ?? null;
    if (hasPendingTransfer) {
      predecessorBlockId = currentBlockId;
      currentBlockId = executingBlockId;
      hasPendingTransfer = false;
    } else if (executingBlockId !== currentBlockId) {
      predecessorBlockId = currentBlockId;
      currentBlockId = executingBlockId;
    }

    if (instruction.type === "Label") {
      programCounter++;
      continue;
    }

    if (instruction.type === "Phi") {
      const incoming = instruction.incoming.find(
        (candidate) => candidate.blockId === predecessorBlockId,
      );
      if (!incoming) {
        throw new Error(
          `Phi value "${instruction.result}" has no incoming value for predecessor "${predecessorBlockId ?? "entry"}".`,
        );
      }

      variables.set(instruction.result, evaluate(incoming.value));
      programCounter++;
      continue;
    }

    if (instruction.type === "Assign") {
      variables.set(
        instruction.variable,
        evaluate(instruction.value),
      );

      programCounter++;
      continue;
    }

    if (instruction.type === "Return") {
      return {
        returned: true,
        value: evaluate(instruction.value),
      };
    }

    if (instruction.type === "Jump") {
      hasPendingTransfer = true;
      programCounter = findLabel(instruction.target);
      continue;
    }

    if (instruction.type === "Branch") {
      const conditionIsTrue = evaluateComparison(
        instruction.condition,
      );

      hasPendingTransfer = true;
      programCounter = conditionIsTrue
        ? findLabel(instruction.trueTarget)
        : findLabel(instruction.falseTarget);

      continue;
    }

    // The remaining instruction type is Binary.
    const left = evaluate(instruction.left);
    const right = evaluate(instruction.right);

    let value = 0;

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

    if (!Number.isFinite(value)) {
      throw new Error(
        "Arithmetic operation produced a non-finite result",
      );
    }

    variables.set(instruction.result, value);
    programCounter++;
  }

  return {
    returned: false,
    value: undefined,
  };
}
