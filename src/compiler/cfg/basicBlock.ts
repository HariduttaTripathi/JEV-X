import type { Instruction } from "../jir/instruction.js";

export interface BasicBlock {
  id: string;
  instructions: Instruction[];
}

/**
 * Splits a linear instruction sequence into basic blocks.
 * Instructions after a Return begin a separate, unreachable block.
 */
export function createBasicBlocks(
  instructions: Instruction[],
): BasicBlock[] {
  if (instructions.length === 0) {
    return [];
  }

  const blocks: BasicBlock[] = [];
  let currentInstructions: Instruction[] = [];

  for (const instruction of instructions) {
    currentInstructions.push(instruction);

    if (instruction.type === "Return") {
      blocks.push({
        id: `B${blocks.length + 1}`,
        instructions: currentInstructions,
      });

      currentInstructions = [];
    }
  }

  if (currentInstructions.length > 0) {
    blocks.push({
      id: `B${blocks.length + 1}`,
      instructions: currentInstructions,
    });
  }

  return blocks;
}