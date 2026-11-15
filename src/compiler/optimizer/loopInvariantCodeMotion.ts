import type { Instruction, Operand } from "../jir/instruction.js";
import { buildCFG, type ControlFlowGraph } from "../cfg/cfg.js";
import { computeDominators } from "../cfg/dominators.js";

export interface LoopInvariantCodeMotionResult {
  instructions: Instruction[];
  appliedRules: string[];
}

interface NaturalLoop {
  header: string;
  blocks: Set<string>;
}

interface VariableUse {
  variable: string;
  blockId: string;
  instructionIndex: number;
}

function getDefinitions(instruction: Instruction): string[] {
  if (instruction.type === "Assign") {
    return [instruction.variable];
  }
  if (instruction.type === "Binary" || instruction.type === "Phi") {
    return [instruction.result];
  }
  return [];
}

function getOperands(instruction: Instruction): Operand[] {
  switch (instruction.type) {
    case "Assign":
      return [instruction.value];
    case "Binary":
      return [instruction.left, instruction.right];
    case "Return":
      return [instruction.value];
    case "Branch":
      return [
        instruction.condition.left,
        instruction.condition.right,
      ];
    case "Phi":
      return instruction.incoming.map((incoming) => incoming.value);
    case "Label":
    case "Jump":
      return [];
  }
}

function findNaturalLoops(
  graph: ControlFlowGraph,
  dominators: Map<string, Set<string>>,
): NaturalLoop[] {
  const loops = new Map<string, Set<string>>();
  const reachable = new Set(graph.reachableBlockIds);

  for (const block of graph.blocks) {
    if (!reachable.has(block.id)) {
      continue;
    }
    for (const successor of graph.successors[block.id] ?? []) {
      if (!reachable.has(successor)) {
        continue;
      }
      if (!dominators.get(block.id)?.has(successor)) {
        continue;
      }

      const loop = loops.get(successor) ?? new Set([successor]);
      loop.add(block.id);
      const pending = block.id === successor ? [] : [block.id];
      while (pending.length > 0) {
        const current = pending.pop();
        if (!current) {
          continue;
        }
        for (const predecessor of graph.predecessors[current] ?? []) {
          if (!reachable.has(predecessor)) {
            continue;
          }
          if (loop.has(predecessor)) {
            continue;
          }
          loop.add(predecessor);
          if (predecessor !== successor) {
            pending.push(predecessor);
          }
        }
      }
      loops.set(successor, loop);
    }
  }

  return [...loops]
    .map(([header, blocks]) => ({ header, blocks }))
    .sort((left, right) => left.blocks.size - right.blocks.size);
}

function collectUses(graph: ControlFlowGraph): VariableUse[] {
  const uses: VariableUse[] = [];

  for (const block of graph.blocks) {
    for (
      let instructionIndex = 0;
      instructionIndex < block.instructions.length;
      instructionIndex++
    ) {
      const instruction = block.instructions[instructionIndex];
      if (!instruction) {
        continue;
      }

      if (instruction.type === "Phi") {
        for (const incoming of instruction.incoming) {
          if (incoming.value.type === "Variable") {
            const predecessorBlock = graph.blocks.find(
              (candidate) => candidate.id === incoming.blockId,
            );
            uses.push({
              variable: incoming.value.name,
              blockId: incoming.blockId,
              instructionIndex: predecessorBlock?.instructions.length ?? 0,
            });
          }
        }
        continue;
      }

      for (const operand of getOperands(instruction)) {
        if (operand.type === "Variable") {
          uses.push({
            variable: operand.name,
            blockId: block.id,
            instructionIndex,
          });
        }
      }
    }
  }

  return uses;
}

function getUniquePreheader(
  graph: ControlFlowGraph,
  loop: NaturalLoop,
): string | undefined {
  const outsidePredecessors = (
    graph.predecessors[loop.header] ?? []
  ).filter((blockId) => !loop.blocks.has(blockId));
  if (outsidePredecessors.length !== 1) {
    return undefined;
  }

  const preheader = outsidePredecessors[0];
  if (
    !preheader ||
    (graph.successors[preheader] ?? []).length !== 1 ||
    graph.successors[preheader]?.[0] !== loop.header
  ) {
    return undefined;
  }

  const preheaderBlock = graph.blocks.find(
    (block) => block.id === preheader,
  );
  const terminator = preheaderBlock?.instructions.at(-1);
  if (
    terminator?.type === "Branch" ||
    terminator?.type === "Return"
  ) {
    return undefined;
  }
  return preheader;
}

function canHoistAssignment(
  variable: string,
  blockId: string,
  instructionIndex: number,
  loop: NaturalLoop,
  uses: VariableUse[],
  dominators: Map<string, Set<string>>,
): boolean {
  const variableUses = uses.filter((use) => use.variable === variable);
  if (
    variableUses.length === 0 ||
    variableUses.some((use) => !loop.blocks.has(use.blockId))
  ) {
    return false;
  }

  return variableUses.every((use) => {
    if (!dominators.get(use.blockId)?.has(blockId)) {
      return false;
    }
    return use.blockId !== blockId || instructionIndex < use.instructionIndex;
  });
}

export function hoistLoopInvariants(
  instructions: Instruction[],
): LoopInvariantCodeMotionResult {
  const graph = buildCFG(instructions);
  const dominators = computeDominators(graph);
  const loops = findNaturalLoops(graph, dominators);
  const uses = collectUses(graph);
  const definitionCounts = new Map<string, number>();

  for (const block of graph.blocks) {
    for (const instruction of block.instructions) {
      if (!instruction) {
        continue;
      }
      for (const variable of getDefinitions(instruction)) {
        definitionCounts.set(
          variable,
          (definitionCounts.get(variable) ?? 0) + 1,
        );
      }
    }
  }

  const moved = new Map<string, Set<number>>();
  const hoisted = new Map<string, Instruction[]>();

  for (const loop of loops) {
    const preheader = getUniquePreheader(graph, loop);
    if (!preheader) {
      continue;
    }

    for (const block of graph.blocks) {
      if (!loop.blocks.has(block.id) || block.id === preheader) {
        continue;
      }
      for (let index = 0; index < block.instructions.length; index++) {
        const instruction = block.instructions[index];
        if (
          moved.get(block.id)?.has(index) ||
          instruction?.type !== "Assign" ||
          instruction.value.type !== "Constant" ||
          definitionCounts.get(instruction.variable) !== 1 ||
          !canHoistAssignment(
            instruction.variable,
            block.id,
            index,
            loop,
            uses,
            dominators,
          )
        ) {
          continue;
        }

        const blockMoves = moved.get(block.id) ?? new Set<number>();
        blockMoves.add(index);
        moved.set(block.id, blockMoves);
        const instructionsToHoist = hoisted.get(preheader) ?? [];
        instructionsToHoist.push(instruction);
        hoisted.set(preheader, instructionsToHoist);
      }
    }
  }

  if (moved.size === 0) {
    return { instructions, appliedRules: [] };
  }

  const result = graph.blocks.flatMap((block) => {
    const blockInstructions = block.instructions.filter(
      (_instruction, index) => !moved.get(block.id)?.has(index),
    );
    const toHoist = hoisted.get(block.id);
    if (!toHoist) {
      return blockInstructions;
    }

    const lastInstruction = blockInstructions.at(-1);
    const insertionIndex =
      lastInstruction?.type === "Jump"
        ? blockInstructions.length - 1
        : blockInstructions.length;
    blockInstructions.splice(insertionIndex, 0, ...toHoist);
    return blockInstructions;
  });

  return {
    instructions: result,
    appliedRules: ["loop-invariant-code-motion"],
  };
}
