import { describe, expect, it } from "vitest";

import type { Instruction, JIRProgram, Operand } from "../../src/compiler/jir/instruction.js";
import { checkEquivalence } from "../../src/compiler/optimizer/equivalence.js";
import { OptimizationPassManager } from "../../src/compiler/optimizer/passManager.js";
import { compile } from "../../src/compiler/compile.js";
import { lowerToJIR } from "../../src/compiler/jir/lower.js";
import { executeJIR } from "../../src/compiler/jir/interpreter.js";
import { buildSSA, destroySSA } from "../../src/compiler/ssa/ssa.js";
import { verifyJIR } from "../../src/compiler/optimizer/verifier.js";

function createRandomJIRPrograms(seed: number, count: number): JIRProgram[] {
  let state = seed >>> 0;
  const next = (): number => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state;
  };
  const operators = ["+", "-", "*"] as const;
  const programs: JIRProgram[] = [];

  for (let programIndex = 0; programIndex < count; programIndex++) {
    const instructions: Instruction[] = [
      {
        type: "Assign",
        variable: "v0",
        value: { type: "Constant", value: (next() % 11) - 5 },
      },
    ];

    for (let resultIndex = 1; resultIndex <= 8; resultIndex++) {
      const createOperand = (): Operand => {
        if (next() % 3 === 0) {
          return {
            type: "Constant",
            value: (next() % 5) - 2,
          };
        }
        return {
          type: "Variable",
          name: `v${next() % resultIndex}`,
        };
      };

      instructions.push({
        type: "Binary",
        result: `v${resultIndex}`,
        operator: operators[next() % operators.length]!,
        left: createOperand(),
        right: createOperand(),
      });
    }

    instructions.push({
      type: "Return",
      value: { type: "Variable", name: "v8" },
    });
    programs.push({ instructions });
  }

  return programs;
}

describe("differential and randomized optimization verification", () => {
  it("recognizes the same deterministic runtime error on both programs", () => {
    const program: JIRProgram = {
      instructions: [
        {
          type: "Binary",
          result: "unused",
          operator: "/",
          left: { type: "Constant", value: 1 },
          right: { type: "Constant", value: 0 },
        },
        { type: "Return", value: { type: "Constant", value: 0 } },
      ],
    };

    expect(checkEquivalence(program, program)).toMatchObject({
      equivalent: true,
      originalError: "Error: Division by zero",
      optimizedError: "Error: Division by zero",
    });
  });

  it("distinguishes different runtime errors", () => {
    const divisionByZero: JIRProgram = {
      instructions: [
        {
          type: "Binary",
          result: "value",
          operator: "/",
          left: { type: "Constant", value: 1 },
          right: { type: "Constant", value: 0 },
        },
      ],
    };
    const overflow: JIRProgram = {
      instructions: [
        {
          type: "Binary",
          result: "value",
          operator: "*",
          left: { type: "Constant", value: Number.MAX_VALUE },
          right: { type: "Constant", value: 2 },
        },
      ],
    };

    expect(checkEquivalence(divisionByZero, overflow)).toMatchObject({
      equivalent: false,
      reason: "Programs produce different runtime errors.",
    });
  });

  it("treats positive and negative zero as distinct results", () => {
    const negativeZero: JIRProgram = {
      instructions: [
        { type: "Return", value: { type: "Constant", value: -0 } },
      ],
    };
    const positiveZero: JIRProgram = {
      instructions: [
        { type: "Return", value: { type: "Constant", value: 0 } },
      ],
    };

    expect(checkEquivalence(negativeZero, positiveZero).equivalent).toBe(false);
  });

  it("preserves behavior for a reproducible corpus of generated JIR programs", () => {
    const manager = new OptimizationPassManager();
    const programs = createRandomJIRPrograms(0x4a455658, 64);

    for (const [index, program] of programs.entries()) {
      const optimized = manager.run(program).program;
      const equivalence = checkEquivalence(program, optimized);
      expect(equivalence.equivalent, `generated JIR case ${index}`).toBe(true);
    }
  });

  it("preserves behavior for seeded nested source programs", () => {
    let state = 0x4a455658 >>> 0;
    const next = (): number => {
      state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
      return state;
    };

    for (let index = 0; index < 32; index++) {
      const limit = 1 + (next() % 3);
      const increment = 1 + (next() % 3);
      const source =
        `let i = 0; let total = 0; while (i < ${limit}) { ` +
        `let j = 0; while (j < ${limit}) { ` +
        `if (j == 1) { total = total + ${increment * 10}; } ` +
        `else { total = total + ${increment}; } ` +
        `j = j + 1; } i = i + 1; } return total;`;

      const original = lowerToJIR(compile(source));
      const optimized = new OptimizationPassManager().run(original).program;
      const equivalence = checkEquivalence(original, optimized);
      expect(equivalence.equivalent, `generated source case ${index}`).toBe(true);
    }
  });

  it("rejects malformed source with deterministic syntax errors", () => {
    const malformed = [
      "let x 10;",
      "if (x < 1) { return x;",
      "while (x) { x = 1; }",
      "let x = ;",
      "x = 1;",
      "let x = 9007199254740992;",
    ];

    for (const source of malformed) {
      expect(() => lowerToJIR(compile(source)), source).toThrow();
    }
  });

  it("preserves nested loop behavior through SSA construction and destruction", () => {
    const program = lowerToJIR(compile(
      "let i = 0; let total = 0; while (i < 3) { let j = 0; while (j < 2) { total = total + i + j; j = j + 1; } i = i + 1; } return total;",
    ));
    const ssa = buildSSA(program);
    const destruction = destroySSA(ssa, { coalesceCopies: true });

    expect(destruction.program.instructions.some(
      (instruction) => instruction.type === "Phi",
    )).toBe(false);
    expect(verifyJIR(destruction.program, {
      allowMultipleDefinitions: true,
    }).valid).toBe(true);
    expect(checkEquivalence(program, destruction.program).equivalent).toBe(true);
  });

  it("preserves division-by-zero and non-finite runtime errors", () => {
    const programs: JIRProgram[] = [
      {
        instructions: [
          { type: "Binary", result: "x", operator: "/", left: { type: "Constant", value: 1 }, right: { type: "Constant", value: 0 } },
          { type: "Return", value: { type: "Variable", name: "x" } },
        ],
      },
      {
        instructions: [
          { type: "Binary", result: "x", operator: "*", left: { type: "Constant", value: Number.MAX_VALUE }, right: { type: "Constant", value: 2 } },
          { type: "Return", value: { type: "Variable", name: "x" } },
        ],
      },
    ];

    for (const program of programs) {
      const optimized = new OptimizationPassManager().run(program).program;
      expect(checkEquivalence(program, optimized).equivalent).toBe(true);
    }
  });
});
