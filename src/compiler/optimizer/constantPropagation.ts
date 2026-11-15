import type {
  Comparison,
  Instruction,
  Operand,
} from "../jir/instruction.js";

export interface ConstantPropagationResult {
  instructions: Instruction[];
  appliedRules: string[];
}

function resolveOperand(
  operand: Operand,
  constants: Map<string, number>,
  changed: { value: boolean },
): Operand {
  if (operand.type !== "Variable" || !constants.has(operand.name)) {
    return operand;
  }
  changed.value = true;
  return {
    type: "Constant",
    value: constants.get(operand.name)!,
  };
}

function resolveComparison(
  comparison: Comparison,
  constants: Map<string, number>,
  changed: { value: boolean },
): Comparison {
  return {
    ...comparison,
    left: resolveOperand(comparison.left, constants, changed),
    right: resolveOperand(comparison.right, constants, changed),
  };
}

export function propagateConstants(
  instructions: Instruction[],
): ConstantPropagationResult {
  const constants = new Map<string, number>();
  const optimized: Instruction[] = [];
  const changed = { value: false };

  for (const instruction of instructions) {
    if (instruction.type === "Label" || instruction.type === "Jump") {
      constants.clear();
      optimized.push(instruction);
      continue;
    }

    if (instruction.type === "Branch") {
      optimized.push({
        ...instruction,
        condition: resolveComparison(instruction.condition, constants, changed),
      });
      constants.clear();
      continue;
    }

    if (instruction.type === "Return") {
      optimized.push({
        ...instruction,
        value: resolveOperand(instruction.value, constants, changed),
      });
      constants.clear();
      continue;
    }

    if (instruction.type === "Phi") {
      constants.clear();
      optimized.push(instruction);
      continue;
    }

    if (instruction.type === "Assign") {
      const value = resolveOperand(instruction.value, constants, changed);
      optimized.push({ ...instruction, value });
      if (value.type === "Constant") {
        constants.set(instruction.variable, value.value);
      } else {
        constants.delete(instruction.variable);
      }
      continue;
    }

    const left = resolveOperand(instruction.left, constants, changed);
    const right = resolveOperand(instruction.right, constants, changed);
    optimized.push({ ...instruction, left, right });
    constants.delete(instruction.result);
  }

  return {
    instructions: optimized,
    appliedRules: changed.value ? ["constant-propagation"] : [],
  };
}
