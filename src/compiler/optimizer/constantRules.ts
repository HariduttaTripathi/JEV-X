import type { Instruction } from "../jir/instruction.js";
import { simplifyAlgebraicIdentities } from "./algebraicSimplification.js";
import { foldConstants } from "./constantFolding.js";
import { propagateConstants } from "./constantPropagation.js";

export interface ConstantOptimizationResult {
  instructions: Instruction[];
  appliedRules: string[];
}

function fingerprint(instructions: Instruction[]): string {
  return JSON.stringify(instructions);
}

export function optimizeInstructionsWithTrace(
  instructions: Instruction[],
): ConstantOptimizationResult {
  let current = instructions;
  const appliedRules = new Set<string>();
  const seen = new Set([fingerprint(current)]);

  for (let iteration = 0; iteration < 8; iteration++) {
    const propagation = propagateConstants(current);
    const folding = foldConstants(propagation.instructions);
    const simplification = simplifyAlgebraicIdentities(folding.instructions);
    for (const rule of [
      ...propagation.appliedRules,
      ...folding.appliedRules,
      ...simplification.appliedRules,
    ]) {
      appliedRules.add(rule);
    }

    const next = simplification.instructions;
    const nextFingerprint = fingerprint(next);
    if (nextFingerprint === fingerprint(current)) {
      return {
        instructions: next,
        appliedRules: [...appliedRules],
      };
    }
    if (seen.has(nextFingerprint)) {
      throw new Error("Constant optimization rules entered a cycle.");
    }
    seen.add(nextFingerprint);
    current = next;
  }

  throw new Error("Constant optimization rules did not converge.");
}

export function optimizeInstructions(
  instructions: Instruction[],
): Instruction[] {
  return optimizeInstructionsWithTrace(instructions).instructions;
}
