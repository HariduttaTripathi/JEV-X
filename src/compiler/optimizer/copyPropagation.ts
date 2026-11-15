import type {
  Comparison,
  Instruction,
  Operand,
} from "../jir/instruction.js";

export interface CopyPropagationResult {
  instructions: Instruction[];
  appliedRules: string[];
}

function resolveCopy(
  operand: Operand,
  copies: Map<string, string>,
): Operand {
  if (operand.type !== "Variable") {
    return operand;
  }

  let name = operand.name;
  const visited = new Set<string>();
  while (copies.has(name) && !visited.has(name)) {
    visited.add(name);
    name = copies.get(name)!;
  }

  return name === operand.name
    ? operand
    : { type: "Variable", name };
}

function mapComparison(
  comparison: Comparison,
  copies: Map<string, string>,
): Comparison {
  return {
    ...comparison,
    left: resolveCopy(comparison.left, copies),
    right: resolveCopy(comparison.right, copies),
  };
}

export function propagateCopies(
  instructions: Instruction[],
): CopyPropagationResult {
  const copies = new Map<string, string>();
  const optimized: Instruction[] = [];
  let changed = false;

  const invalidate = (variable: string): void => {
    copies.delete(variable);
    for (const [copy, source] of copies) {
      if (source === variable) {
        copies.delete(copy);
      }
    }
  };

  for (const instruction of instructions) {
    switch (instruction.type) {
      case "Label":
        copies.clear();
        optimized.push(instruction);
        break;
      case "Assign": {
        const value = resolveCopy(instruction.value, copies);
        changed ||= value !== instruction.value;
        optimized.push({ ...instruction, value });
        invalidate(instruction.variable);
        if (
          value.type === "Variable" &&
          value.name !== instruction.variable
        ) {
          copies.set(instruction.variable, value.name);
        }
        break;
      }
      case "Binary": {
        const left = resolveCopy(instruction.left, copies);
        const right = resolveCopy(instruction.right, copies);
        changed ||= left !== instruction.left || right !== instruction.right;
        optimized.push({ ...instruction, left, right });
        invalidate(instruction.result);
        break;
      }
      case "Branch": {
        const condition = mapComparison(instruction.condition, copies);
        changed ||=
          condition.left !== instruction.condition.left ||
          condition.right !== instruction.condition.right;
        optimized.push({ ...instruction, condition });
        copies.clear();
        break;
      }
      case "Return": {
        const value = resolveCopy(instruction.value, copies);
        changed ||= value !== instruction.value;
        optimized.push({ ...instruction, value });
        copies.clear();
        break;
      }
      case "Jump":
        optimized.push(instruction);
        copies.clear();
        break;
      case "Phi":
        optimized.push(instruction);
        copies.clear();
        break;
    }
  }

  return {
    instructions: optimized,
    appliedRules: changed ? ["copy-propagation"] : [],
  };
}
