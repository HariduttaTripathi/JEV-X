import { describe, expect, it } from "vitest";

import { buildCFG } from "../../src/compiler/cfg/cfg.js";
import {
  AnalysisManager,
  analyzeAvailableExpressions,
  analyzeLiveness,
} from "../../src/compiler/cfg/dataFlow.js";

describe("JIR data-flow analysis", () => {
  it("propagates phi operands along their incoming edges", () => {
    const graph = buildCFG([
      {
        type: "Branch",
        condition: {
          operator: "==",
          left: { type: "Constant", value: 1 },
          right: { type: "Constant", value: 1 },
        },
        trueTarget: "LEFT",
        falseTarget: "RIGHT",
      },
      { type: "Label", name: "LEFT" },
      { type: "Assign", variable: "left#1", value: { type: "Constant", value: 1 } },
      { type: "Jump", target: "MERGE" },
      { type: "Label", name: "RIGHT" },
      { type: "Assign", variable: "right#1", value: { type: "Constant", value: 2 } },
      { type: "Jump", target: "MERGE" },
      { type: "Label", name: "MERGE" },
      {
        type: "Phi",
        result: "value#1",
        incoming: [
          { blockId: "B2", value: { type: "Variable", name: "left#1" } },
          { blockId: "B3", value: { type: "Variable", name: "right#1" } },
        ],
      },
      { type: "Return", value: { type: "Variable", name: "value#1" } },
    ]);

    const analysis = analyzeLiveness(graph);
    expect(analysis.liveOut.get("B1")).toEqual(new Set());
    expect(analysis.liveOut.get("B2")).toContain("left#1");
    expect(analysis.liveOut.get("B3")).toContain("right#1");
    expect(analysis.liveIn.get("B4")).toEqual(new Set());
  });

  it("intersects available expressions across control-flow paths", () => {
    const graph = buildCFG([
      {
        type: "Branch",
        condition: {
          operator: "==",
          left: { type: "Constant", value: 1 },
          right: { type: "Constant", value: 1 },
        },
        trueTarget: "COMPUTE",
        falseTarget: "SKIP",
      },
      { type: "Label", name: "COMPUTE" },
      {
        type: "Binary",
        result: "first",
        operator: "+",
        left: { type: "Variable", name: "a" },
        right: { type: "Variable", name: "b" },
      },
      { type: "Jump", target: "MERGE" },
      { type: "Label", name: "SKIP" },
      { type: "Jump", target: "MERGE" },
      { type: "Label", name: "MERGE" },
      {
        type: "Binary",
        result: "second",
        operator: "+",
        left: { type: "Variable", name: "a" },
        right: { type: "Variable", name: "b" },
      },
      { type: "Return", value: { type: "Variable", name: "second" } },
    ]);

    const analysis = analyzeAvailableExpressions(graph);
    const expression = [...analysis.expressions.keys()][0];
    expect(expression).toBeDefined();
    expect(analysis.availableIn.get("B4")).not.toContain(expression);
    expect(analysis.availableOut.get("B4")).toContain(expression);
  });

  it("invalidates cached analyses when the IR changes", () => {
    const original = [
      { type: "Assign", variable: "x", value: { type: "Constant", value: 1 } },
      { type: "Return", value: { type: "Variable", name: "x" } },
    ] as const;
    const manager = new AnalysisManager(original);

    expect(manager.getLiveness().liveIn.get("B1")).toEqual(new Set());
    const revision = manager.revision;

    manager.setInstructions([
      { type: "Return", value: { type: "Variable", name: "x" } },
    ]);

    expect(manager.revision).toBe(revision + 1);
    expect(manager.getLiveness().liveIn.get("B1")).toEqual(new Set(["x"]));
  });

  it("returns defensive copies from cached analyses", () => {
    const manager = new AnalysisManager([
      { type: "Return", value: { type: "Constant", value: 1 } },
    ]);

    manager.getLiveness().liveIn.get("B1")?.add("external mutation");
    expect(manager.getLiveness().liveIn.get("B1")).toEqual(new Set());
  });
});
