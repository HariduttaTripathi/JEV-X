import type { Instruction, JIRProgram } from "../jir/instruction.js";
import { simplifyCFG } from "./cfgSimplification.js";
import { eliminateCommonSubexpressions } from "./commonSubexpressionElimination.js";
import { propagateCopies } from "./copyPropagation.js";
import { eliminateDeadCodeWithTrace } from "./deadCode.js";
import { foldConstants } from "./constantFolding.js";
import { propagateConstants } from "./constantPropagation.js";
import { simplifyAlgebraicIdentities } from "./algebraicSimplification.js";
import { hoistLoopInvariants } from "./loopInvariantCodeMotion.js";
import { reduceStrength } from "./strengthReduction.js";
import { verifyJIR } from "./verifier.js";

export interface OptimizationPassResult {
  program: JIRProgram;
  appliedRules: string[];
}

export interface OptimizationPass {
  name: string;
  run(program: JIRProgram): OptimizationPassResult;
}

export interface OptimizationPassManagerResult {
  program: JIRProgram;
  appliedPasses: string[];
  appliedRules: string[];
  iterations: number;
}

export interface OptimizationPassManagerOptions {
  passes?: readonly OptimizationPass[];
  maxIterations?: number;
}

function verifyProgram(program: JIRProgram, context: string): void {
  const verification = verifyJIR(program, {
    allowMultipleDefinitions: true,
  });
  if (!verification.valid) {
    throw new Error(
      `${context}: ${verification.errors.join(" ")}`,
    );
  }
}

function fingerprint(instructions: Instruction[]): string {
  return JSON.stringify(instructions);
}

function createDefaultPasses(): OptimizationPass[] {
  return [
    {
      name: "cfg-simplification",
      run: (program) => simplifyCFG(program),
    },
    {
      name: "loop-invariant-code-motion",
      run: (program) => {
        const result = hoistLoopInvariants(program.instructions);
        return {
          program: { instructions: result.instructions },
          appliedRules: result.appliedRules,
        };
      },
    },
    {
      name: "constant-propagation",
      run: (program) => {
        const result = propagateConstants(program.instructions);
        return {
          program: { instructions: result.instructions },
          appliedRules: result.appliedRules,
        };
      },
    },
    {
      name: "constant-folding",
      run: (program) => {
        const result = foldConstants(program.instructions);
        return {
          program: { instructions: result.instructions },
          appliedRules: result.appliedRules,
        };
      },
    },
    {
      name: "algebraic-simplification",
      run: (program) => {
        const result = simplifyAlgebraicIdentities(program.instructions);
        return {
          program: { instructions: result.instructions },
          appliedRules: result.appliedRules,
        };
      },
    },
    {
      name: "strength-reduction",
      run: (program) => {
        const result = reduceStrength(program.instructions);
        return {
          program: { instructions: result.instructions },
          appliedRules: result.appliedRules,
        };
      },
    },
    {
      name: "copy-propagation",
      run: (program) => {
        const result = propagateCopies(program.instructions);
        return {
          program: { instructions: result.instructions },
          appliedRules: result.appliedRules,
        };
      },
    },
    {
      name: "common-subexpression-elimination",
      run: (program) => {
        const result = eliminateCommonSubexpressions(
          program.instructions,
        );
        return {
          program: { instructions: result.instructions },
          appliedRules: result.appliedRules,
        };
      },
    },
    {
      name: "dead-code-elimination",
      run: (program) => eliminateDeadCodeWithTrace(program),
    },
  ];
}

export class OptimizationPassManager {
  private readonly passes: readonly OptimizationPass[];
  private readonly maxIterations: number;

  constructor(options: OptimizationPassManagerOptions = {}) {
    this.passes = options.passes ?? createDefaultPasses();
    this.maxIterations = options.maxIterations ?? 8;
    if (
      !Number.isInteger(this.maxIterations) ||
      this.maxIterations < 1
    ) {
      throw new Error("Maximum pass-manager iterations must be a positive integer.");
    }
  }

  run(program: JIRProgram): OptimizationPassManagerResult {
    verifyProgram(program, "Cannot optimize invalid JIR");

    let current: JIRProgram = {
      instructions: [...program.instructions],
    };
    const appliedPasses = new Set<string>();
    const appliedRules = new Set<string>();
    const seenPrograms = new Set([fingerprint(current.instructions)]);

    for (let iteration = 1; iteration <= this.maxIterations; iteration++) {
      let changedThisIteration = false;

      for (const pass of this.passes) {
        const before = fingerprint(current.instructions);
        const result = pass.run(current);
        const after = fingerprint(result.program.instructions);
        if (before === after) {
          continue;
        }

        verifyProgram(
          result.program,
          `Optimization pass "${pass.name}" produced invalid JIR`,
        );
        current = result.program;
        changedThisIteration = true;
        appliedPasses.add(pass.name);
        if (
          pass.name === "constant-propagation" ||
          pass.name === "constant-folding" ||
          pass.name === "algebraic-simplification"
        ) {
          appliedPasses.add("constant-rules");
        }
        for (const rule of result.appliedRules) {
          appliedRules.add(rule);
        }
      }

      if (!changedThisIteration) {
        return {
          program: current,
          appliedPasses: [...appliedPasses],
          appliedRules: [...appliedRules],
          iterations: iteration,
        };
      }

      const currentFingerprint = fingerprint(current.instructions);
      if (seenPrograms.has(currentFingerprint)) {
        throw new Error(
          "Optimization passes entered a cycle; the candidate was not accepted.",
        );
      }
      seenPrograms.add(currentFingerprint);
    }

    throw new Error(
      `Optimization passes did not converge within ${this.maxIterations} iterations.`,
    );
  }
}
