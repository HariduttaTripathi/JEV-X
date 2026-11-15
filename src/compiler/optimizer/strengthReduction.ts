import type { Instruction } from "../jir/instruction.js";

export interface StrengthReductionResult {
  instructions: Instruction[];
  appliedRules: string[];
}

export function reduceStrength(
  instructions: Instruction[],
): StrengthReductionResult {
  let changed = false;
  const optimized = instructions.map((instruction): Instruction => {
    if (instruction.type !== "Binary" || instruction.operator !== "*") {
      return instruction;
    }

    const doubledOperand =
      instruction.left.type === "Constant" &&
      instruction.left.value === 2
        ? instruction.right
        : instruction.right.type === "Constant" &&
            instruction.right.value === 2
          ? instruction.left
          : undefined;
    if (!doubledOperand) {
      return instruction;
    }

    changed = true;
    return {
      type: "Binary",
      result: instruction.result,
      operator: "+",
      left: doubledOperand,
      right: { ...doubledOperand },
    };
  });

  return {
    instructions: optimized,
    appliedRules: changed ? ["strength-reduction"] : [],
  };
}
