
import type { JIRProgram } from "../jir/instruction.js";
import { executeJIR } from "../jir/interpreter.js";

export interface EquivalenceResult {
  equivalent: boolean;
  originalValue?: number;
  optimizedValue?: number;
  reason: string;
}

export function checkEquivalence(
  original: JIRProgram,
  optimized: JIRProgram,
): EquivalenceResult {
  try {
    const originalResult = executeJIR(original);
    const optimizedResult = executeJIR(optimized);

    if (
      originalResult.returned !== optimizedResult.returned
    ) {
      return {
        equivalent: false,
        reason: "Programs differ in return behavior.",
      };
    }

    if (
      originalResult.value !== optimizedResult.value
    ) {
      return {
        equivalent: false,
        originalValue: originalResult.value,
        optimizedValue: optimizedResult.value,
        reason: "Programs return different values.",
      };
    }

    return {
      equivalent: true,
      originalValue: originalResult.value,
      optimizedValue: optimizedResult.value,
      reason: "Both programs produce the same result.",
    };
  } catch (error) {
    return {
      equivalent: false,
      reason:
        error instanceof Error
          ? `Execution failed: ${error.message}`
          : "Execution failed with an unknown error.",
    };
  }
}
