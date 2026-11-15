import type { Instruction, Operand } from "../jir/instruction.js";

export interface AlgebraicSimplificationResult {
  instructions: Instruction[];
  appliedRules: string[];
}

function simplify(
  operator: "+" | "-" | "*" | "/",
  left: Operand,
  right: Operand,
): Operand | undefined {
  if (operator === "+") {
    if (right.type === "Constant" && right.value === 0) {
      return left;
    }
    if (left.type === "Constant" && left.value === 0) {
      return right;
    }
  }

  if (
    (operator === "-" || operator === "/") &&
    right.type === "Constant" &&
    right.value === (operator === "-" ? 0 : 1)
  ) {
    return left;
  }

  if (operator === "*") {
    if (right.type === "Constant" && right.value === 1) {
      return left;
    }
    if (left.type === "Constant" && left.value === 1) {
      return right;
    }
  }

  return undefined;
}

export function simplifyAlgebraicIdentities(
  instructions: Instruction[],
): AlgebraicSimplificationResult {
  let changed = false;
  const optimized = instructions.map((instruction): Instruction => {
    if (instruction.type !== "Binary") {
      return instruction;
    }

    const value = simplify(
      instruction.operator,
      instruction.left,
      instruction.right,
    );
    if (!value) {
      return instruction;
    }

    changed = true;
    return {
      type: "Assign",
      variable: instruction.result,
      value,
    };
  });

  return {
    instructions: optimized,
    appliedRules: changed
      ? ["arithmetic-identity-simplification"]
      : [],
  };
}
