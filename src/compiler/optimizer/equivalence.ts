
import type { JIRProgram } from "../jir/instruction.js";
import {
  executeJIR,
  type ExecutionResult,
} from "../jir/interpreter.js";

export interface EquivalenceResult {
  equivalent: boolean;
  originalValue?: number;
  optimizedValue?: number;
  originalError?: string;
  optimizedError?: string;
  reason: string;
}

type ExecutionOutcome =
  | {
      result: ExecutionResult;
    }
  | {
      error: string;
    };

function execute(program: JIRProgram): ExecutionOutcome {
  try {
    return { result: executeJIR(program) };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? `${error.name}: ${error.message}`
          : String(error),
    };
  }
}

export function checkEquivalence(
  original: JIRProgram,
  optimized: JIRProgram,
): EquivalenceResult {
  const originalOutcome = execute(original);
  const optimizedOutcome = execute(optimized);

  if ("error" in originalOutcome || "error" in optimizedOutcome) {
    if ("error" in originalOutcome && "error" in optimizedOutcome) {
      const equivalent = originalOutcome.error === optimizedOutcome.error;
      return {
        equivalent,
        originalError: originalOutcome.error,
        optimizedError: optimizedOutcome.error,
        reason: equivalent
          ? "Both programs produce the same runtime error."
          : "Programs produce different runtime errors.",
      };
    }
    return {
      equivalent: false,
      ...("error" in originalOutcome
        ? { originalError: originalOutcome.error }
        : {}),
      ...("error" in optimizedOutcome
        ? { optimizedError: optimizedOutcome.error }
        : {}),
      reason:
        "Execution failed for one program while the other completed normally.",
    };
  }

  if (originalOutcome.result.returned !== optimizedOutcome.result.returned) {
    return {
      equivalent: false,
      reason: "Programs differ in return behavior.",
    };
  }

  if (!Object.is(originalOutcome.result.value, optimizedOutcome.result.value)) {
    return {
      equivalent: false,
      originalValue: originalOutcome.result.value,
      optimizedValue: optimizedOutcome.result.value,
      reason: "Programs return different values.",
    };
  }

  return {
    equivalent: true,
    originalValue: originalOutcome.result.value,
    optimizedValue: optimizedOutcome.result.value,
    reason: "Both programs produce the same result.",
  };
}
