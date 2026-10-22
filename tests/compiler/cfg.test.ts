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
  });
});