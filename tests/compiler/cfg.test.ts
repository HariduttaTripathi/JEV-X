
import { describe, expect, it } from "vitest";

import type { Instruction } from "../../src/compiler/jir/instruction.js";
import { createBasicBlocks } from "../../src/compiler/cfg/basicBlock.js";
import { buildCFG } from "../../src/compiler/cfg/cfg.js";

describe("JEV-X basic blocks", () => {
  it("returns no blocks for an empty program", () => {
    expect(createBasicBlocks([])).toEqual([]);
  });

  it("groups straight-line instructions into one block", () => {
    const instructions: Instruction[] = [
      {
        type: "Assign",
        variable: "x",
        value: { type: "Constant", value: 10 },
      },
      {
        type: "Return",
        value: { type: "Variable", name: "x" },
      },
    ];

    const blocks = createBasicBlocks(instructions);

    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.id).toBe("B1");
    expect(blocks[0]?.instructions).toEqual(instructions);
  });

  it("starts a separate block after Return", () => {
    const instructions: Instruction[] = [
      {
        type: "Return",
        value: { type: "Constant", value: 1 },
      },
      {
        type: "Assign",
        variable: "x",
        value: { type: "Constant", value: 2 },
      },
    ];

    const blocks = createBasicBlocks(instructions);

    expect(blocks).toHaveLength(2);
    expect(blocks[0]?.instructions[0]?.type).toBe("Return");
    expect(blocks[1]?.instructions[0]?.type).toBe("Assign");
  });

  it("starts a new block at every Label", () => {
    const instructions: Instruction[] = [
      {
        type: "Assign",
        variable: "x",
        value: { type: "Constant", value: 1 },
      },
      { type: "Label", name: "NEXT" },
      {
        type: "Return",
        value: { type: "Variable", name: "x" },
      },
    ];

    const blocks = createBasicBlocks(instructions);

    expect(blocks).toHaveLength(2);
    expect(blocks[0]?.instructions).toHaveLength(1);
    expect(blocks[1]?.instructions[0]).toEqual({
      type: "Label",
      name: "NEXT",
    });
  });

  it("ends a block after Jump", () => {
    const instructions: Instruction[] = [
      { type: "Jump", target: "END" },
      { type: "Label", name: "END" },
      {
        type: "Return",
        value: { type: "Constant", value: 1 },
      },
    ];

    const blocks = createBasicBlocks(instructions);

    expect(blocks).toHaveLength(2);
    expect(blocks[0]?.instructions[0]?.type).toBe("Jump");
    expect(blocks[1]?.instructions[0]?.type).toBe("Label");
  });

  it("ends a block after Branch", () => {
    const instructions: Instruction[] = [
      {
        type: "Branch",
        condition: {
          operator: "==",
          left: { type: "Constant", value: 1 },
          right: { type: "Constant", value: 1 },
        },
        trueTarget: "TRUE",
        falseTarget: "FALSE",
      },
      { type: "Label", name: "TRUE" },
      {
        type: "Return",
        value: { type: "Constant", value: 1 },
      },
      { type: "Label", name: "FALSE" },
      {
        type: "Return",
        value: { type: "Constant", value: 0 },
      },
    ];

    const blocks = createBasicBlocks(instructions);

    expect(blocks).toHaveLength(3);
    expect(blocks[0]?.instructions[0]?.type).toBe("Branch");
    expect(blocks[1]?.instructions[0]?.type).toBe("Label");
    expect(blocks[2]?.instructions[0]?.type).toBe("Label");
  });

  it("does not create an empty block for consecutive labels", () => {
    const instructions: Instruction[] = [
      { type: "Label", name: "FIRST" },
      { type: "Label", name: "SECOND" },
      {
        type: "Return",
        value: { type: "Constant", value: 1 },
      },
    ];

    const blocks = createBasicBlocks(instructions);

    expect(blocks).toHaveLength(2);
    expect(
      blocks.every((block) => block.instructions.length > 0),
    ).toBe(true);
  });
});

describe("JEV-X control-flow graph", () => {
  it("uses the first block as the entry", () => {
    const graph = buildCFG([
      {
        type: "Return",
        value: { type: "Constant", value: 42 },
      },
    ]);

    expect(graph.entryBlockId).toBe("B1");
    expect(graph.blocks).toHaveLength(1);
    expect(graph.edges).toEqual([]);
  });

  it("does not create an edge after Return", () => {
    const graph = buildCFG([
      {
        type: "Return",
        value: { type: "Constant", value: 1 },
      },
      {
        type: "Return",
        value: { type: "Constant", value: 2 },
      },
    ]);

    expect(graph.blocks).toHaveLength(2);
    expect(graph.edges).toEqual([]);
  });

  it("handles an empty program", () => {
    expect(buildCFG([])).toEqual({
      entryBlockId: null,
      blocks: [],
      edges: [],
    });
    expect(buildCFG([]).predecessors).toEqual({});
    expect(buildCFG([]).successors).toEqual({});
    expect(buildCFG([]).exitBlockIds).toEqual([]);
    expect(buildCFG([]).reachableBlockIds).toEqual([]);
    expect(buildCFG([]).unreachableBlockIds).toEqual([]);
  });

  it("creates an edge for an unconditional Jump", () => {
    const graph = buildCFG([
      {
        type: "Jump",
        target: "END",
      },
      {
        type: "Assign",
        variable: "x",
        value: { type: "Constant", value: 99 },
      },
      {
        type: "Label",
        name: "END",
      },
      {
        type: "Return",
        value: { type: "Constant", value: 10 },
      },
    ]);

    expect(graph.edges).toContainEqual({
      from: "B1",
      to: "B3",
    });
  });

  it("creates both true and false edges for a Branch", () => {
    const graph = buildCFG([
      {
        type: "Branch",
        condition: {
          operator: ">",
          left: { type: "Constant", value: 5 },
          right: { type: "Constant", value: 3 },
        },
        trueTarget: "TRUE",
        falseTarget: "FALSE",
      },
      {
        type: "Label",
        name: "TRUE",
      },
      {
        type: "Return",
        value: { type: "Constant", value: 1 },
      },
      {
        type: "Label",
        name: "FALSE",
      },
      {
        type: "Return",
        value: { type: "Constant", value: 0 },
      },
    ]);

    expect(graph.edges).toContainEqual({
      from: "B1",
      to: "B2",
    });

    expect(graph.edges).toContainEqual({
      from: "B1",
      to: "B3",
    });

    expect(graph.edges).toHaveLength(2);
  });

  it("creates a backward edge for a loop", () => {
    const graph = buildCFG([
      {
        type: "Assign",
        variable: "counter",
        value: { type: "Constant", value: 0 },
      },
      {
        type: "Label",
        name: "LOOP",
      },
      {
        type: "Branch",
        condition: {
          operator: "<",
          left: { type: "Variable", name: "counter" },
          right: { type: "Constant", value: 3 },
        },
        trueTarget: "LOOP",
        falseTarget: "END",
      },
      {
        type: "Label",
        name: "END",
      },
      {
        type: "Return",
        value: { type: "Variable", name: "counter" },
      },
    ]);

    expect(graph.edges).toContainEqual({
      from: "B2",
      to: "B2",
    });

    expect(graph.edges).toContainEqual({
      from: "B2",
      to: "B3",
    });
  });

  it("creates a sequential edge between ordinary blocks", () => {
    const graph = buildCFG([
      {
        type: "Assign",
        variable: "x",
        value: { type: "Constant", value: 1 },
      },
      {
        type: "Label",
        name: "NEXT",
      },
      {
        type: "Return",
        value: { type: "Variable", name: "x" },
      },
    ]);

    expect(graph.edges).toEqual([
      {
        from: "B1",
        to: "B2",
      },
    ]);
  });
});
