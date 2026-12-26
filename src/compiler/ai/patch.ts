import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type {
  Comparison,
  Instruction,
  JIRProgram,
  Operand,
  PhiIncoming,
} from "../jir/instruction.js";
import { buildCFG } from "../cfg/cfg.js";
import { evaluateAcceptance, type AcceptanceResult } from "../optimizer/acceptance.js";
import { verifyJIR } from "../optimizer/verifier.js";

const operandSchema: z.ZodType<Operand> = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("Constant"),
    value: z.number().finite(),
  }).strict(),
  z.object({
    type: z.literal("Variable"),
    name: z.string().min(1),
  }).strict(),
]);

const comparisonSchema: z.ZodType<Comparison> = z.object({
  operator: z.enum(["==", "!=", "<", ">", "<=", ">="]),
  left: operandSchema,
  right: operandSchema,
}).strict();

const phiIncomingSchema: z.ZodType<PhiIncoming> = z.object({
  blockId: z.string().min(1),
  value: operandSchema,
}).strict();

export const instructionSchema: z.ZodType<Instruction> = z.discriminatedUnion(
  "type",
  [
    z.object({
      type: z.literal("Binary"),
      result: z.string().min(1),
      operator: z.enum(["+", "-", "*", "/"]),
      left: operandSchema,
      right: operandSchema,
    }).strict(),
    z.object({
      type: z.literal("Assign"),
      variable: z.string().min(1),
      value: operandSchema,
    }).strict(),
    z.object({
      type: z.literal("Return"),
      value: operandSchema,
    }).strict(),
    z.object({
      type: z.literal("Label"),
      name: z.string().min(1),
    }).strict(),
    z.object({
      type: z.literal("Jump"),
      target: z.string().min(1),
    }).strict(),
    z.object({
      type: z.literal("Branch"),
      condition: comparisonSchema,
      trueTarget: z.string().min(1),
      falseTarget: z.string().min(1),
    }).strict(),
    z.object({
      type: z.literal("Phi"),
      result: z.string().min(1),
      incoming: z.array(phiIncomingSchema),
    }).strict(),
  ],
);

const changeSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("replace_instruction"),
    instruction_index: z.number().int().nonnegative(),
    expected_instruction: instructionSchema,
    replacement_instruction: instructionSchema,
  }).strict(),
  z.object({
    action: z.literal("remove_instruction"),
    instruction_index: z.number().int().nonnegative(),
    expected_instruction: instructionSchema,
  }).strict(),
]);

const preconditionSchema = z.object({
  kind: z.literal("instruction_matches"),
  instruction_index: z.number().int().nonnegative(),
  expected_instruction: instructionSchema,
}).strict();

export const patchSchema = z.object({
  schema_version: z.literal("1.0"),
  candidate_id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/),
  target_block: z.string().min(1).nullable(),
  transformation_name: z.enum([
    "constant_folding",
    "arithmetic_identity",
    "dead_assignment",
  ]),
  preconditions: z.array(preconditionSchema).min(1).max(16),
  changes: z.array(changeSchema).min(1).max(16),
  expected_effect: z.string().min(1).max(1000),
  explanation: z.string().min(1).max(4000),
  confidence: z.number().finite().min(0).max(1),
}).strict();

export type OptimizationPatch = z.infer<typeof patchSchema>;

export interface PatchApplicationResult {
  applied: boolean;
  candidate?: JIRProgram;
  acceptance?: AcceptanceResult;
  errors: string[];
}

function sameInstruction(left: Instruction, right: Instruction): boolean {
  return isDeepStrictEqual(left, right);
}

function sameOperand(left: Operand, right: Operand): boolean {
  return isDeepStrictEqual(left, right);
}

function validateTransformation(
  transformation: OptimizationPatch["transformation_name"],
  change: OptimizationPatch["changes"][number],
): string | undefined {
  const original = change.expected_instruction;
  if (transformation === "constant_folding") {
    if (
      change.action !== "replace_instruction" ||
      original.type !== "Binary" ||
      original.left.type !== "Constant" ||
      original.right.type !== "Constant" ||
      change.replacement_instruction.type !== "Assign" ||
      change.replacement_instruction.variable !== original.result ||
      change.replacement_instruction.value.type !== "Constant"
    ) {
      return "Constant folding must replace a constant Binary with an Assign to the same result.";
    }

    const left = original.left.value;
    const right = original.right.value;
    let expectedValue: number;
    switch (original.operator) {
      case "+":
        expectedValue = left + right;
        break;
      case "-":
        expectedValue = left - right;
        break;
      case "*":
        expectedValue = left * right;
        break;
      case "/":
        if (right === 0) {
          return "Division by zero cannot be folded.";
        }
        expectedValue = left / right;
        break;
    }

    if (
      !Number.isFinite(expectedValue) ||
      !Object.is(change.replacement_instruction.value.value, expectedValue)
    ) {
      return "Replacement constant does not match the computed result.";
    }
    return undefined;
  }

  if (transformation === "arithmetic_identity") {
    if (
      change.action !== "replace_instruction" ||
      original.type !== "Binary" ||
      change.replacement_instruction.type !== "Assign" ||
      change.replacement_instruction.variable !== original.result
    ) {
      return "Arithmetic identity must replace a Binary with an Assign to the same result.";
    }

    const value = change.replacement_instruction.value;
    const rightIsZero =
      original.right.type === "Constant" &&
      Object.is(original.right.value, 0);
    const rightIsOne =
      original.right.type === "Constant" && original.right.value === 1;
    const valid =
      ((original.operator === "-" && rightIsZero) &&
        sameOperand(value, original.left)) ||
      ((original.operator === "*" || original.operator === "/") &&
        rightIsOne &&
        sameOperand(value, original.left));
    return valid
      ? undefined
      : "Replacement is not an allowed arithmetic identity or may change signed-zero behavior.";
  }

  if (
    change.action !== "remove_instruction" ||
    original.type !== "Assign"
  ) {
    return "Dead-assignment elimination may remove only Assign instructions.";
  }
  return undefined;
}

function isVariableUsed(
  instructions: Instruction[],
  variable: string,
): boolean {
  return instructions.some((instruction) => {
    switch (instruction.type) {
      case "Assign":
        return (
          instruction.value.type === "Variable" &&
          instruction.value.name === variable
        );
      case "Binary":
        return (
          (instruction.left.type === "Variable" &&
            instruction.left.name === variable) ||
          (instruction.right.type === "Variable" &&
            instruction.right.name === variable)
        );
      case "Return":
        return (
          instruction.value.type === "Variable" &&
          instruction.value.name === variable
        );
      case "Branch":
        return (
          (instruction.condition.left.type === "Variable" &&
            instruction.condition.left.name === variable) ||
          (instruction.condition.right.type === "Variable" &&
            instruction.condition.right.name === variable)
        );
      case "Phi":
        return instruction.incoming.some(
          (incoming) =>
            incoming.value.type === "Variable" &&
            incoming.value.name === variable,
        );
      case "Label":
      case "Jump":
        return false;
    }
  });
}

export function applyOptimizationPatch(
  program: JIRProgram,
  patchValue: unknown,
): PatchApplicationResult {
  const parsed = patchSchema.safeParse(patchValue);
  if (!parsed.success) {
    return {
      applied: false,
      errors: parsed.error.issues.map(
        (issue) => `${issue.path.join(".") || "patch"}: ${issue.message}`,
      ),
    };
  }

  const patch = parsed.data;
  const originalVerification = verifyJIR(program, {
    allowMultipleDefinitions: true,
  });
  if (!originalVerification.valid) {
    return {
      applied: false,
      errors: [
        `Original JIR is invalid: ${originalVerification.errors.join("; ")}`,
      ],
    };
  }

  const indexes = new Set<number>();
  const expectedInstructions = new Map<number, Instruction>();
  for (const precondition of patch.preconditions) {
    if (expectedInstructions.has(precondition.instruction_index)) {
      return {
        applied: false,
        errors: ["Patch contains duplicate instruction preconditions."],
      };
    }
    expectedInstructions.set(
      precondition.instruction_index,
      precondition.expected_instruction,
    );
  }

  const graph = buildCFG(program.instructions);
  const blockByInstruction = new Map<number, string>();
  let instructionIndex = 0;
  for (const block of graph.blocks) {
    for (const _instruction of block.instructions) {
      blockByInstruction.set(instructionIndex++, block.id);
    }
  }

  for (const change of patch.changes) {
    const index = change.instruction_index;
    if (indexes.has(index)) {
      return {
        applied: false,
        errors: ["Patch changes an instruction more than once."],
      };
    }
    indexes.add(index);

    const current = program.instructions[index];
    if (!current || !sameInstruction(current, change.expected_instruction)) {
      return {
        applied: false,
        errors: [`Precondition failed for instruction ${index}.`],
      };
    }
    if (
      !sameInstruction(
        expectedInstructions.get(index) ?? current,
        change.expected_instruction,
      ) ||
      !expectedInstructions.has(index)
    ) {
      return {
        applied: false,
        errors: [`Patch is missing a matching precondition for instruction ${index}.`],
      };
    }
    if (
      patch.target_block !== null &&
      blockByInstruction.get(index) !== patch.target_block
    ) {
      return {
        applied: false,
        errors: [`Instruction ${index} is not in target block "${patch.target_block}".`],
      };
    }

    const transformationError = validateTransformation(
      patch.transformation_name,
      change,
    );
    if (transformationError) {
      return { applied: false, errors: [transformationError] };
    }

    if (
      patch.transformation_name === "dead_assignment" &&
      change.expected_instruction.type === "Assign" &&
      isVariableUsed(program.instructions, change.expected_instruction.variable)
    ) {
      return {
        applied: false,
        errors: [
          `Cannot remove assignment to "${change.expected_instruction.variable}" because the variable is used.`,
        ],
      };
    }
  }

  if (expectedInstructions.size !== indexes.size) {
    return {
      applied: false,
      errors: ["Every precondition must correspond to exactly one change."],
    };
  }

  const candidateInstructions = [...program.instructions];
  for (const change of [...patch.changes].sort(
    (left, right) => right.instruction_index - left.instruction_index,
  )) {
    if (change.action === "remove_instruction") {
      candidateInstructions.splice(change.instruction_index, 1);
    } else {
      candidateInstructions[change.instruction_index] =
        change.replacement_instruction;
    }
  }

  const candidate: JIRProgram = { instructions: candidateInstructions };
  const candidateVerification = verifyJIR(candidate, {
    allowMultipleDefinitions: true,
  });
  if (!candidateVerification.valid) {
    return {
      applied: false,
      candidate,
      errors: [
        `Candidate JIR is invalid: ${candidateVerification.errors.join("; ")}`,
      ],
    };
  }

  const acceptance = evaluateAcceptance(program, candidate);
  return {
    applied: true,
    candidate,
    acceptance,
    errors: [],
  };
}
