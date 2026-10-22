import type { Instruction } from "../jir/instruction.js";
import {
  createBasicBlocks,
  type BasicBlock,
} from "./basicBlock.js";

export interface CFGEdge {
  from: string;
  to: string;
}

export interface ControlFlowGraph {
  entryBlockId: string | null;
  blocks: BasicBlock[];
  edges: CFGEdge[];
}

export function buildCFG(
  instructions: Instruction[],
): ControlFlowGraph {
  const blocks = createBasicBlocks(instructions);
  const edges: CFGEdge[] = [];

  for (let i = 0; i < blocks.length - 1; i++) {
    const currentBlock = blocks[i];
    const nextBlock = blocks[i + 1];

    if (!currentBlock || !nextBlock) {
      continue;
    }

    const lastInstruction =
      currentBlock.instructions[
        currentBlock.instructions.length - 1
      ];

    if (lastInstruction?.type !== "Return") {
      edges.push({
        from: currentBlock.id,
        to: nextBlock.id,
      });
    }
  }

  return {
    entryBlockId: blocks[0]?.id ?? null,
    blocks,
    edges,
  };
}