
import { describe, expect, it } from "vitest";

import {
  createOptimizationStatistics,
  formatOptimizationStatistics,
} from "../../src/compiler/diagnostics/statistics.js";

import type { JIRProgram } from "../../src/compiler/jir/instruction.js";

describe("optimization statistics", () => {
  const original: JIRProgram = {
    instructions: [
      {
        type: "Binary",
        result: "%t1",
        operator: "+",
        left: { type: "Constant", value: 10 },
        right: { type: "Constant", value: 20 },
      },
      {
        type: "Assign",
        variable: "x",
        value: { type: "Variable", name: "%t1" },
      },
      {
        type: "Return",
        value: { type: "Variable", name: "x" },
      },
    ],
  };

  const optimized: JIRProgram = {
    instructions: [
      {
        type: "Return",
        value: { type: "Constant", value: 30 },
      },
    ],
  };

  const execution = {
    returned: true,
    value: 30,
  };

  it("calculates instruction reduction correctly", () => {
    const statistics = createOptimizationStatistics({
      original,
      optimized,
      originalExecution: execution,
      optimizedExecution: execution,
      accepted: true,
      reason: "Candidate passed checks.",
    });

    expect(statistics.originalInstructionCount).toBe(3);
    expect(statistics.optimizedInstructionCount).toBe(1);
    expect(statistics.instructionsRemoved).toBe(2);
    expect(statistics.reductionPercentage).toBe(66.67);
  });

  it("detects different execution results", () => {
    const statistics = createOptimizationStatistics({
      original,
      optimized,
      originalExecution: execution,
      optimizedExecution: {
        returned: true,
        value: 25,
      },
      accepted: false,
      reason: "Execution results differ.",
    });

    expect(statistics.executionResultsMatch).toBe(false);
    expect(statistics.accepted).toBe(false);
  });

  it("handles an empty original program", () => {
    const statistics = createOptimizationStatistics({
      original: { instructions: [] },
      optimized: { instructions: [] },
      originalExecution: {
        returned: false,
        value: undefined,
      },
      optimizedExecution: {
        returned: false,
        value: undefined,
      },
      accepted: true,
      reason: "Both programs are empty.",
    });

    expect(statistics.reductionPercentage).toBe(0);
    expect(statistics.instructionsRemoved).toBe(0);
  });

  it("formats statistics into a readable report", () => {
    const statistics = createOptimizationStatistics({
      original,
      optimized,
      originalExecution: execution,
      optimizedExecution: execution,
      accepted: true,
      reason: "Candidate passed checks.",
      appliedRules: [
        "constant-folding",
        "dead-code-elimination",
      ],
    });

    const report = formatOptimizationStatistics(statistics);

    expect(report).toContain("Instruction reduction: 66.67%");
    expect(report).toContain("Execution results match: true");
    expect(report).toContain(
      "Applied rules: constant-folding, dead-code-elimination",
    );
  });
});
