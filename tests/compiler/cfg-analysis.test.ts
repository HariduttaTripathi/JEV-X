import { describe, expect, it } from "vitest";

import { buildCFG, validateCFG } from "../../src/compiler/cfg/cfg.js";
import {
  buildDominatorTree,
  computeDominanceFrontier,
  computeDominators,
  computeImmediateDominators,
} from "../../src/compiler/cfg/dominators.js";
import { analyzeUseDef } from "../../src/compiler/cfg/useDef.js";
import {
  AnalysisManager,
  analyzeAvailableExpressions,
  analyzeLiveness,
} from "../../src/compiler/cfg/dataFlow.js";
import { executeJIR } from "../../src/compiler/jir/interpreter.js";
import type { Instruction, JIRProgram } from "../../src/compiler/jir/instruction.js";
import { verifyJIR } from "../../src/compiler/optimizer/verifier.js";
import {
  buildSSA,
  destroySSA,
  coalesceDestructedCopies,
  validateSSA,
} from "../../src/compiler/ssa/ssa.js";

describe("CFG analysis", () => {
  it("exposes predecessor, successor, reachability, and exit information", () => {
    const graph = buildCFG([
      {
        type: "Branch",
        condition: {
          operator: ">",
          left: { type: "Constant", value: 1 },
          right: { type: "Constant", value: 0 },
        },
        trueTarget: "YES",
        falseTarget: "NO",
      },
      { type: "Label", name: "YES" },
      { type: "Return", value: { type: "Constant", value: 1 } },
      { type: "Label", name: "NO" },
      { type: "Return", value: { type: "Constant", value: 0 } },
      { type: "Label", name: "UNREACHABLE" },
      { type: "Return", value: { type: "Constant", value: -1 } },
    ]);

    expect(graph.predecessors.B1).toEqual([]);
    expect(graph.successors.B1).toEqual(["B2", "B3"]);
    expect(graph.predecessors.B2).toEqual(["B1"]);
    expect(graph.exitBlockIds).toEqual(["B2", "B3", "B4"]);
    expect(graph.reachableBlockIds).toEqual(["B1", "B2", "B3"]);
    expect(graph.unreachableBlockIds).toEqual(["B4"]);
    expect(validateCFG(graph)).toEqual([]);
  });

  it("reports unresolved branch targets and duplicate labels", () => {
    const graph = buildCFG([
      { type: "Label", name: "DUPLICATE" },
      {
        type: "Branch",
        condition: {
          operator: "==",
          left: { type: "Constant", value: 0 },
          right: { type: "Constant", value: 1 },
        },
        trueTarget: "DUPLICATE",
        falseTarget: "MISSING",
      },
      { type: "Label", name: "DUPLICATE" },
      { type: "Return", value: { type: "Constant", value: 0 } },
    ]);

    expect(validateCFG(graph).join("\n")).toContain(
      'Label "DUPLICATE" is defined more than once.',
    );
    expect(validateCFG(graph).join("\n")).toContain(
      'Branch references undefined label "MISSING".',
    );
  });

  it("computes dominators, immediate dominators, tree, and merge frontiers", () => {
    const graph = buildCFG([
      {
        type: "Branch",
        condition: {
          operator: ">",
          left: { type: "Constant", value: 1 },
          right: { type: "Constant", value: 0 },
        },
        trueTarget: "LEFT",
        falseTarget: "RIGHT",
      },
      { type: "Label", name: "LEFT" },
      { type: "Jump", target: "MERGE" },
      { type: "Label", name: "RIGHT" },
      { type: "Jump", target: "MERGE" },
      { type: "Label", name: "MERGE" },
      { type: "Return", value: { type: "Constant", value: 0 } },
    ]);

    const dominators = computeDominators(graph);
    expect(dominators.get("B1")).toEqual(new Set(["B1"]));
    expect(dominators.get("B2")).toEqual(new Set(["B1", "B2"]));
    expect(dominators.get("B3")).toEqual(new Set(["B1", "B3"]));
    expect(dominators.get("B4")).toEqual(new Set(["B1", "B4"]));

    const immediateDominators = computeImmediateDominators(graph);
    expect(immediateDominators.get("B1")).toBeNull();
    expect(immediateDominators.get("B4")).toBe("B1");
    const tree = buildDominatorTree(graph);
    expect(tree.children.get("B1")).toEqual(["B2", "B3", "B4"]);

    const frontier = computeDominanceFrontier(graph);
    expect(frontier.get("B2")).toContain("B4");
    expect(frontier.get("B3")).toContain("B4");
    expect(frontier.get("B1")).toEqual([]);
  });

  it("computes a loop header frontier and supports backward edges", () => {
    const graph = buildCFG([
      { type: "Assign", variable: "i", value: { type: "Constant", value: 0 } },
      { type: "Label", name: "LOOP" },
      {
        type: "Branch",
        condition: {
          operator: "<",
          left: { type: "Variable", name: "i" },
          right: { type: "Constant", value: 3 },
        },
        trueTarget: "BODY",
        falseTarget: "END",
      },
      { type: "Label", name: "BODY" },
      { type: "Jump", target: "LOOP" },
      { type: "Label", name: "END" },
      { type: "Return", value: { type: "Variable", name: "i" } },
    ]);

    expect(graph.successors.B2).toEqual(["B3", "B4"]);
    expect(graph.successors.B3).toEqual(["B2"]);
    expect(computeDominanceFrontier(graph).get("B3")).toContain("B2");
    expect(computeDominanceFrontier(graph).get("B2")).toContain("B2");
  });

  it("ignores unreachable predecessors when computing dominators", () => {
    const graph = buildCFG([
      {
        type: "Branch",
        condition: {
          operator: "==",
          left: { type: "Constant", value: 1 },
          right: { type: "Constant", value: 1 },
        },
        trueTarget: "TARGET",
        falseTarget: "OTHER",
      },
      { type: "Label", name: "DEAD" },
      { type: "Jump", target: "TARGET" },
      { type: "Label", name: "OTHER" },
      { type: "Jump", target: "TARGET" },
      { type: "Label", name: "TARGET" },
      { type: "Return", value: { type: "Constant", value: 1 } },
    ]);

    expect(graph.unreachableBlockIds).toEqual(["B2"]);
    expect(computeDominators(graph).get("B4")).toEqual(
      new Set(["B1", "B4"]),
    );
    expect(computeImmediateDominators(graph).has("B2")).toBe(false);
    expect(buildDominatorTree(graph).rootBlockIds).toEqual(["B1"]);
    expect(buildDominatorTree(graph).children.has("B2")).toBe(false);
  });

  it("rejects inconsistent CFG metadata before computing dominators", () => {
    const graph = buildCFG([
      { type: "Return", value: { type: "Constant", value: 1 } },
    ]);
    graph.successors.B1?.push("missing");

    expect(() => computeDominators(graph)).toThrow(
      "Cannot analyze invalid CFG",
    );
  });
});

describe("JIR use-def analysis", () => {
  it("tracks reaching definitions through a branch merge", () => {
    const instructions: Instruction[] = [
      { type: "Assign", variable: "x", value: { type: "Constant", value: 1 } },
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
      { type: "Assign", variable: "x", value: { type: "Constant", value: 2 } },
      { type: "Jump", target: "MERGE" },
      { type: "Label", name: "RIGHT" },
      { type: "Jump", target: "MERGE" },
      { type: "Label", name: "MERGE" },
      { type: "Return", value: { type: "Variable", name: "x" } },
    ];

    const analysis = analyzeUseDef(instructions);
    const useIndex = instructions.length - 1;
    expect(analysis.useDef.get(useIndex)).toEqual([0, 3]);
    expect(analysis.defUse.get(0)?.[0]?.instructionIndex).toBe(useIndex);
    expect(analysis.defUse.get(3)?.[0]?.instructionIndex).toBe(useIndex);
    expect(analysis.multipleDefinitions.get("x")).toHaveLength(2);
    expect(analysis.undefinedVariables).toEqual([]);
    expect(analysis.reachingDefinitionsIn.get("B4")).toEqual(
      new Set([0, 3]),
    );
  });

  it("detects variables not defined on every incoming path", () => {
    const instructions: Instruction[] = [
      {
        type: "Branch",
        condition: {
          operator: "==",
          left: { type: "Constant", value: 1 },
          right: { type: "Constant", value: 1 },
        },
        trueTarget: "DEFINED",
        falseTarget: "UNDEFINED",
      },
      { type: "Label", name: "DEFINED" },
      { type: "Assign", variable: "x", value: { type: "Constant", value: 2 } },
      { type: "Jump", target: "MERGE" },
      { type: "Label", name: "UNDEFINED" },
      { type: "Jump", target: "MERGE" },
      { type: "Label", name: "MERGE" },
      { type: "Return", value: { type: "Variable", name: "x" } },
    ];

    expect(analyzeUseDef(instructions).undefinedVariables).toEqual(["x"]);
  });

  it("kills prior loop definitions after a new block definition", () => {
    const instructions: Instruction[] = [
      { type: "Assign", variable: "x", value: { type: "Constant", value: 0 } },
      { type: "Label", name: "LOOP" },
      {
        type: "Binary",
        result: "x",
        operator: "+",
        left: { type: "Variable", name: "x" },
        right: { type: "Constant", value: 1 },
      },
      {
        type: "Branch",
        condition: {
          operator: "<",
          left: { type: "Variable", name: "x" },
          right: { type: "Constant", value: 3 },
        },
        trueTarget: "LOOP",
        falseTarget: "EXIT",
      },
      { type: "Label", name: "EXIT" },
      { type: "Return", value: { type: "Variable", name: "x" } },
    ];

    const analysis = analyzeUseDef(instructions);
    expect(analysis.useDef.get(3)).toEqual([2]);
    expect(analysis.undefinedVariables).toEqual([]);
  });
});

describe("reusable data-flow analyses", () => {
  it("computes live-in and live-out sets through a loop", () => {
    const graph = buildCFG([
      { type: "Assign", variable: "i", value: { type: "Constant", value: 0 } },
      { type: "Label", name: "LOOP" },
      {
        type: "Branch",
        condition: {
          operator: "<",
          left: { type: "Variable", name: "i" },
          right: { type: "Constant", value: 3 },
        },
        trueTarget: "BODY",
        falseTarget: "EXIT",
      },
      { type: "Label", name: "BODY" },
      {
        type: "Binary",
        result: "i",
        operator: "+",
        left: { type: "Variable", name: "i" },
        right: { type: "Constant", value: 1 },
      },
      { type: "Jump", target: "LOOP" },
      { type: "Label", name: "EXIT" },
      { type: "Return", value: { type: "Variable", name: "i" } },
    ]);

    const analysis = analyzeLiveness(graph);
    expect(analysis.liveIn.get("B1")).toEqual(new Set());
    expect(analysis.liveIn.get("B2")).toEqual(new Set(["i"]));
    expect(analysis.liveOut.get("B2")).toEqual(new Set(["i"]));
    expect(analysis.liveIn.get("B3")).toEqual(new Set(["i"]));
    expect(analysis.liveIn.get("B4")).toEqual(new Set(["i"]));
  });

  it("treats phi operands as uses on their incoming edges", () => {
    const graph = buildCFG([
      {
        type: "Branch",
        condition: {
          operator: "==",
          left: { type: "Constant", value: 0 },
          right: { type: "Constant", value: 1 },
        },
        trueTarget: "LEFT",
        falseTarget: "RIGHT",
      },
      { type: "Label", name: "LEFT" },
      { type: "Assign", variable: "leftValue", value: { type: "Constant", value: 1 } },
      { type: "Jump", target: "MERGE" },
      { type: "Label", name: "RIGHT" },
      { type: "Assign", variable: "rightValue", value: { type: "Constant", value: 2 } },
      { type: "Jump", target: "MERGE" },
      { type: "Label", name: "MERGE" },
      {
        type: "Phi",
        result: "value",
        incoming: [
          { blockId: "B2", value: { type: "Variable", name: "leftValue" } },
          { blockId: "B3", value: { type: "Variable", name: "rightValue" } },
        ],
      },
      { type: "Return", value: { type: "Variable", name: "value" } },
    ]);

    const analysis = analyzeLiveness(graph);
    expect(analysis.liveIn.get("B4")).toEqual(new Set());
    expect(analysis.liveOut.get("B2")).toEqual(new Set(["leftValue"]));
    expect(analysis.liveOut.get("B3")).toEqual(new Set(["rightValue"]));
  });

  it("computes available expressions and kills expressions on redefinition", () => {
    const graph = buildCFG([
      { type: "Label", name: "START" },
      {
        type: "Binary",
        result: "first",
        operator: "+",
        left: { type: "Variable", name: "x" },
        right: { type: "Variable", name: "y" },
      },
      { type: "Jump", target: "REDEFINE" },
      { type: "Label", name: "REDEFINE" },
      { type: "Assign", variable: "x", value: { type: "Constant", value: 4 } },
      { type: "Jump", target: "USE" },
      { type: "Label", name: "USE" },
      { type: "Return", value: { type: "Constant", value: 0 } },
    ]);

    const analysis = analyzeAvailableExpressions(graph);
    const expressionKeys = [...analysis.expressions.keys()];
    expect(expressionKeys).toHaveLength(1);
    expect(analysis.availableOut.get("B1")).toEqual(
      new Set(expressionKeys),
    );
    expect(analysis.availableIn.get("B2")).toEqual(
      new Set(expressionKeys),
    );
    expect(analysis.availableOut.get("B2")).toEqual(new Set());
    expect(analysis.availableIn.get("B3")).toEqual(new Set());
  });

  it("intersects available expressions at a branch merge", () => {
    const graph = buildCFG([
      {
        type: "Branch",
        condition: {
          operator: "==",
          left: { type: "Constant", value: 0 },
          right: { type: "Constant", value: 1 },
        },
        trueTarget: "LEFT",
        falseTarget: "RIGHT",
      },
      { type: "Label", name: "LEFT" },
      {
        type: "Binary",
        result: "leftResult",
        operator: "*",
        left: { type: "Variable", name: "x" },
        right: { type: "Variable", name: "y" },
      },
      { type: "Jump", target: "MERGE" },
      { type: "Label", name: "RIGHT" },
      {
        type: "Binary",
        result: "rightResult",
        operator: "*",
        left: { type: "Variable", name: "x" },
        right: { type: "Variable", name: "y" },
      },
      { type: "Jump", target: "MERGE" },
      { type: "Label", name: "MERGE" },
      { type: "Return", value: { type: "Constant", value: 0 } },
    ]);

    const analysis = analyzeAvailableExpressions(graph);
    const [expressionKey] = analysis.expressions.keys();
    expect(expressionKey).toBeDefined();
    expect(analysis.availableIn.get("B4")).toEqual(
      new Set([expressionKey]),
    );
  });

  it("invalidates cached results when instructions are replaced", () => {
    const first: Instruction[] = [
      { type: "Return", value: { type: "Variable", name: "first" } },
    ];
    const manager = new AnalysisManager(first);
    expect(manager.getLiveness().liveIn.get("B1")).toEqual(
      new Set(["first"]),
    );
    const revision = manager.revision;

    manager.setInstructions([
      { type: "Return", value: { type: "Variable", name: "second" } },
    ]);

    expect(manager.revision).toBe(revision + 1);
    expect(manager.getLiveness().liveIn.get("B1")).toEqual(
      new Set(["second"]),
    );

    const mutableSnapshot = manager.getLiveness();
    mutableSnapshot.liveIn.get("B1")?.add("incorrect");
    expect(manager.getLiveness().liveIn.get("B1")).toEqual(
      new Set(["second"]),
    );
  });
});

describe("SSA construction and validation", () => {
  it("coalesces adjacent repeated assignments without changing the final value", () => {
    const coalesced = coalesceDestructedCopies({
      instructions: [
        { type: "Assign", variable: "x", value: { type: "Constant", value: 1 } },
        { type: "Assign", variable: "x", value: { type: "Constant", value: 2 } },
        { type: "Return", value: { type: "Variable", name: "x" } },
      ],
    });

    expect(coalesced.instructions).toEqual([
      { type: "Assign", variable: "x", value: { type: "Constant", value: 2 } },
      { type: "Return", value: { type: "Variable", name: "x" } },
    ]);
  });

  it("destroys branch phi nodes with edge-split copy assignments", () => {
    const program: JIRProgram = {
      instructions: [
        { type: "Assign", variable: "condition", value: { type: "Constant", value: 1 } },
        {
          type: "Branch",
          condition: {
            operator: "==",
            left: { type: "Variable", name: "condition" },
            right: { type: "Constant", value: 1 },
          },
          trueTarget: "LEFT",
          falseTarget: "RIGHT",
        },
        { type: "Label", name: "LEFT" },
        { type: "Assign", variable: "value", value: { type: "Constant", value: 10 } },
        { type: "Jump", target: "MERGE" },
        { type: "Label", name: "RIGHT" },
        { type: "Assign", variable: "value", value: { type: "Constant", value: 20 } },
        { type: "Jump", target: "MERGE" },
        { type: "Label", name: "MERGE" },
        { type: "Return", value: { type: "Variable", name: "value" } },
      ],
    };

    const ssa = buildSSA(program);
    const destroyed = destroySSA(ssa);

    expect(destroyed.copyCount).toBeGreaterThan(0);
    expect(destroyed.splitBlockCount).toBeGreaterThan(0);
    expect(destroyed.program.instructions.some(
      (instruction) => instruction.type === "Phi",
    )).toBe(false);
    expect(verifyJIR(destroyed.program, {
      allowMultipleDefinitions: true,
    }).valid).toBe(true);
    expect(executeJIR(destroyed.program)).toEqual(executeJIR(program));
  });

  it("destroys an irregular critical-edge CFG and coalesces repeated copies", () => {
    const program: JIRProgram = {
      instructions: [
        { type: "Assign", variable: "c", value: { type: "Constant", value: 1 } },
        {
          type: "Branch",
          condition: {
            operator: "==",
            left: { type: "Variable", name: "c" },
            right: { type: "Constant", value: 1 },
          },
          trueTarget: "MERGE",
          falseTarget: "LEFT",
        },
        { type: "Label", name: "LEFT" },
        { type: "Assign", variable: "x", value: { type: "Constant", value: 2 } },
        { type: "Jump", target: "MERGE" },
        { type: "Label", name: "MERGE" },
        { type: "Phi", result: "x#merge", incoming: [
          { blockId: "B1", value: { type: "Constant", value: 1 } },
          { blockId: "B2", value: { type: "Variable", name: "x" } },
        ] },
        { type: "Return", value: { type: "Variable", name: "x#merge" } },
      ],
    };

    expect(() => validateSSA(program)).not.toThrow();
    const destruction = destroySSA(program, { coalesceCopies: true });
    const coalesced = coalesceDestructedCopies(destruction.program);
    expect(coalesced.instructions.some(
      (instruction) => instruction.type === "Phi",
    )).toBe(false);
  });

  it("destroys loop phi nodes and preserves backedge behavior", () => {
    const program: JIRProgram = {
      instructions: [
        { type: "Assign", variable: "i", value: { type: "Constant", value: 0 } },
        { type: "Label", name: "LOOP" },
        {
          type: "Branch",
          condition: {
            operator: "<",
            left: { type: "Variable", name: "i" },
            right: { type: "Constant", value: 3 },
          },
          trueTarget: "BODY",
          falseTarget: "END",
        },
        { type: "Label", name: "BODY" },
        {
          type: "Binary",
          result: "i",
          operator: "+",
          left: { type: "Variable", name: "i" },
          right: { type: "Constant", value: 1 },
        },
        { type: "Jump", target: "LOOP" },
        { type: "Label", name: "END" },
        { type: "Return", value: { type: "Variable", name: "i" } },
      ],
    };

    const ssa = buildSSA(program);
    const destroyed = destroySSA(ssa);

    expect(destroyed.program.instructions.some(
      (instruction) => instruction.type === "Phi",
    )).toBe(false);
    expect(executeJIR(destroyed.program)).toEqual(executeJIR(program));
  });

  it("prunes unreachable blocks before constructing SSA", () => {
    const program: JIRProgram = {
      instructions: [
        { type: "Assign", variable: "x", value: { type: "Constant", value: 1 } },
        { type: "Jump", target: "LIVE" },
        { type: "Label", name: "DEAD" },
        { type: "Assign", variable: "x", value: { type: "Constant", value: 99 } },
        { type: "Return", value: { type: "Variable", name: "x" } },
        { type: "Label", name: "LIVE" },
        { type: "Return", value: { type: "Variable", name: "x" } },
      ],
    };

    const ssa = buildSSA(program);
    expect(ssa.instructions.some((instruction) =>
      instruction.type === "Assign" &&
      instruction.variable === "x" &&
      instruction.value.type === "Constant" &&
      instruction.value.value === 99,
    )).toBe(false);
    expect(validateSSA(ssa)).toEqual([]);
    expect(executeJIR(ssa)).toEqual(executeJIR(program));
  });

  it("inserts a phi at a branch merge and preserves execution", () => {
    const program: JIRProgram = {
      instructions: [
        { type: "Assign", variable: "condition", value: { type: "Constant", value: 1 } },
        {
          type: "Branch",
          condition: {
            operator: "==",
            left: { type: "Variable", name: "condition" },
            right: { type: "Constant", value: 1 },
          },
          trueTarget: "YES",
          falseTarget: "NO",
        },
        { type: "Label", name: "YES" },
        { type: "Assign", variable: "value", value: { type: "Constant", value: 10 } },
        { type: "Jump", target: "MERGE" },
        { type: "Label", name: "NO" },
        { type: "Assign", variable: "value", value: { type: "Constant", value: 20 } },
        { type: "Jump", target: "MERGE" },
        { type: "Label", name: "MERGE" },
        { type: "Return", value: { type: "Variable", name: "value" } },
      ],
    };

    const ssa = buildSSA(program);
    expect(ssa.instructions.filter((instruction) => instruction.type === "Phi"))
      .toHaveLength(1);
    expect(ssa.phiNodes[0]?.incoming.map((incoming) => incoming.blockId))
      .toEqual(["B2", "B3"]);
    expect(validateSSA(ssa)).toEqual([]);
    expect(verifyJIR(ssa).valid).toBe(true);
    expect(executeJIR(ssa)).toEqual(executeJIR(program));
  });

  it("renames loop-carried values and evaluates backedge phi operands", () => {
    const program: JIRProgram = {
      instructions: [
        { type: "Assign", variable: "i", value: { type: "Constant", value: 0 } },
        { type: "Label", name: "LOOP" },
        {
          type: "Branch",
          condition: {
            operator: "<",
            left: { type: "Variable", name: "i" },
            right: { type: "Constant", value: 3 },
          },
          trueTarget: "BODY",
          falseTarget: "END",
        },
        { type: "Label", name: "BODY" },
        {
          type: "Binary",
          result: "i",
          operator: "+",
          left: { type: "Variable", name: "i" },
          right: { type: "Constant", value: 1 },
        },
        { type: "Jump", target: "LOOP" },
        { type: "Label", name: "END" },
        { type: "Return", value: { type: "Variable", name: "i" } },
      ],
    };

    const ssa = buildSSA(program);
    expect(ssa.phiNodes).toHaveLength(1);
    expect(ssa.phiNodes[0]?.incoming.map((incoming) => incoming.blockId))
      .toEqual(["B1", "B3"]);
    expect(validateSSA(ssa)).toEqual([]);
    expect(executeJIR(ssa)).toEqual(executeJIR(program));
  });

  it("rejects malformed phi inputs and non-dominating SSA uses", () => {
    const invalid: JIRProgram = {
      instructions: [
        {
          type: "Phi",
          result: "x#2",
          incoming: [
            {
              blockId: "B99",
              value: { type: "Variable", name: "missing#1" },
            },
          ],
        },
        { type: "Return", value: { type: "Variable", name: "x#2" } },
      ],
    };

    expect(validateSSA(invalid).join("\n")).toContain(
      "must have exactly one incoming value per predecessor",
    );
  });
});
