
import type { JIRProgram } from "../jir/instruction.js";
import { verifyJIR } from "./verifier.js";
import { checkEquivalence } from "./equivalence.js";

export interface AcceptanceResult {
  accepted: boolean;
  verified: boolean;
  equivalent: boolean;
  reason: string;
  originalInstructionCount: number;
  candidateInstructionCount: number;
}

export function evaluateAcceptance(
  original: JIRProgram,
  candidate: JIRProgram,
): AcceptanceResult {
  const originalInstructionCount =
    original.instructions.length;

  const candidateInstructionCount =
    candidate.instructions.length;

  const originalVerification = verifyJIR(original, {
    allowMultipleDefinitions: true,
  });

  if (!originalVerification.valid) {
    return {
      accepted: false,
      verified: false,
      equivalent: false,
      reason: `Original JIR is invalid: ${originalVerification.errors.join("; ")}`,
      originalInstructionCount,
      candidateInstructionCount,
    };
  }

  // Gate 1: Verify the candidate's structure.
  const candidateVerification = verifyJIR(candidate, {
    allowMultipleDefinitions: true,
  });

  if (!candidateVerification.valid) {
    return {
      accepted: false,
      verified: false,
      equivalent: false,
      reason: `Candidate JIR is invalid: ${candidateVerification.errors.join("; ")}`,
      originalInstructionCount,
      candidateInstructionCount,
    };
  }

  // Gate 2: Compare original and candidate execution.
  const equivalence = checkEquivalence(
    original,
    candidate,
  );

  if (!equivalence.equivalent) {
    return {
      accepted: false,
      verified: true,
      equivalent: false,
      reason: `Equivalence check failed: ${equivalence.reason}`,
      originalInstructionCount,
      candidateInstructionCount,
    };
  }

  // Gate 3: Reject candidates with more instructions.
  if (
    candidateInstructionCount > originalInstructionCount
  ) {
    return {
      accepted: false,
      verified: true,
      equivalent: true,
      reason: "Candidate increases the instruction count.",
      originalInstructionCount,
      candidateInstructionCount,
    };
  }

  return {
    accepted: true,
    verified: true,
    equivalent: true,
    reason:
      "Candidate passed verification, equivalence checks, and instruction-count policy.",
    originalInstructionCount,
    candidateInstructionCount,
  };
}
