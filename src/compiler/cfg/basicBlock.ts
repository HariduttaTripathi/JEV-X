
import type { Instruction } from "../jir/instruction.js";

export interface BasicBlock {
  id: string;
  instructions: Instruction[];
}

/**
 * Splits instructions into basic blocks.
 *
 * A new block starts at every Label.
 * Jump, Branch, and Return terminate the current block.
 */
export function createBasicBlocks(
  instructions: Instruction[],
): BasicBlock[] {
  if (instructions.length === 0) {
    return [];
  }

  const blocks: BasicBlock[] = [];
  let currentInstructions: Instruction[] = [];

  const finishBlock = (): void => {
    if (currentInstructions.length === 0) {
      return;
    }

    blocks.push({
      id: `B${blocks.length + 1}`,
      instructions: currentInstructions,
    });

    currentInstructions = [];
  };

  for (const instruction of instructions) {
    // Every label begins a new basic block.
    if (instruction.type === "Label") {
      finishBlock();
    }

    currentInstructions.push(instruction);

    // Control-flow terminators end the current block.
    if (
      instruction.type === "Return" ||
      instruction.type === "Jump" ||
      instruction.type === "Branch"
    ) {
      finishBlock();
    }
  }

  finishBlock();

  return blocks;
}
