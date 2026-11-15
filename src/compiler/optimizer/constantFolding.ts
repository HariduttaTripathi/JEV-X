import type { Instruction } from "../jir/instruction.js";

export interface ConstantFoldingResult {
  instructions: Instruction[];
  appliedRules: string[];
}

function evaluate(
  operator: "+" | "-" | "*" | "/",
  left: number,
  right: number,
): number | undefined {
  switch (operator) {
    case "+":
      return left + right;
    case "-":
      return left - right;
    case "*":
      return left * right;
    case "/":
      return right === 0 ? undefined : left / right;
  }
}

export function foldConstants(
  instructions: Instruction[],
): ConstantFoldingResult {
  let changed = false;
  const optimized = instructions.map((instruction): Instruction => {
    if (
      instruction.type !== "Binary" ||
      instruction.left.type !== "Constant" ||
      instruction.right.type !== "Constant"
    ) {
      return instruction;
    }

    const value = evaluate(
      instruction.operator,
      instruction.left.value,
      instruction.right.value,
    );
    if (value === undefined || !Number.isFinite(value)) {
      return instruction;
    }

    changed = true;
    return {
      type: "Assign",
      variable: instruction.result,
      value: { type: "Constant", value },
    };
  });

  return {
    instructions: optimized,
    appliedRules: changed ? ["constant-folding"] : [],
  };
}
