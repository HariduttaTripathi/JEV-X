
import type {
  Instruction,
  Operand,
} from "../jir/instruction.js";

export interface ConstantOptimizationResult {
  instructions: Instruction[];
  appliedRules: string[];
}

function resolveOperand(
  operand: Operand,
  knownConstants: Map<string, number>,
  appliedRules: Set<string>,
): Operand {
  if (operand.type === "Constant") {
    return operand;
  }

  if (!knownConstants.has(operand.name)) {
    return operand;
  }

  appliedRules.add("constant-propagation");

  return {
    type: "Constant",
    value: knownConstants.get(operand.name)!,
  };
}

function evaluateBinary(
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
      if (right === 0) return undefined;
      return left / right;
  }
}

function simplifyIdentity(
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
    operator === "-" &&
    right.type === "Constant" &&
    right.value === 0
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

  if (
    operator === "/" &&
    right.type === "Constant" &&
    right.value === 1
  ) {
    return left;
  }

  return undefined;
}

export function optimizeInstructionsWithTrace(
  instructions: Instruction[],
): ConstantOptimizationResult {
  const knownConstants = new Map<string, number>();
  const appliedRules = new Set<string>();
  const optimized: Instruction[] = [];

  for (const instruction of instructions) {
    if (instruction.type === "Return") {
      optimized.push({
        type: "Return",
        value: resolveOperand(
          instruction.value,
          knownConstants,
          appliedRules,
        ),
      });

      continue;
    }

    if (instruction.type === "Assign") {
      const value = resolveOperand(
        instruction.value,
        knownConstants,
        appliedRules,
      );

      optimized.push({
        type: "Assign",
        variable: instruction.variable,
        value,
      });

      if (value.type === "Constant") {
        knownConstants.set(instruction.variable, value.value);
      } else {
        knownConstants.delete(instruction.variable);
      }

      continue;
    }

    const left = resolveOperand(
      instruction.left,
      knownConstants,
      appliedRules,
    );

    const right = resolveOperand(
      instruction.right,
      knownConstants,
      appliedRules,
    );

    if (left.type === "Constant" && right.type === "Constant") {
      const value = evaluateBinary(
        instruction.operator,
        left.value,
        right.value,
      );

      if (value !== undefined && Number.isFinite(value)) {
        appliedRules.add("constant-folding");

        optimized.push({
          type: "Assign",
          variable: instruction.result,
          value: { type: "Constant", value },
        });

        knownConstants.set(instruction.result, value);
        continue;
      }
    }

    const simplified = simplifyIdentity(
      instruction.operator,
      left,
      right,
    );

    if (simplified !== undefined) {
      appliedRules.add("arithmetic-identity-simplification");

      optimized.push({
        type: "Assign",
        variable: instruction.result,
        value: simplified,
      });

      if (simplified.type === "Constant") {
        knownConstants.set(instruction.result, simplified.value);
      } else {
        knownConstants.delete(instruction.result);
      }

      continue;
    }

    optimized.push({
      type: "Binary",
      result: instruction.result,
      operator: instruction.operator,
      left,
      right,
    });

    knownConstants.delete(instruction.result);
  }

  return {
    instructions: optimized,
    appliedRules: [...appliedRules],
  };
}

// Preserve the original API for existing callers and tests.
export function optimizeInstructions(
  instructions: Instruction[],
): Instruction[] {
  return optimizeInstructionsWithTrace(instructions).instructions;
}


