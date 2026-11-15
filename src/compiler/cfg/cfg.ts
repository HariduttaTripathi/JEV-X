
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
  exitBlockIds: string[];
  blocks: BasicBlock[];
  edges: CFGEdge[];
  predecessors: Record<string, string[]>;
  successors: Record<string, string[]>;
  reachableBlockIds: string[];
  unreachableBlockIds: string[];
}

export function buildCFG(
  instructions: Instruction[],
): ControlFlowGraph {
  const blocks = createBasicBlocks(instructions);
  const edges: CFGEdge[] = [];

  // Map each label to the basic block that contains it.
  const labelToBlock = new Map<string, string>();

  for (const block of blocks) {
    for (const instruction of block.instructions) {
      if (instruction.type === "Label" && !labelToBlock.has(instruction.name)) {
        labelToBlock.set(instruction.name, block.id);
      }
    }
  }

  const blockIds = new Set(blocks.map((block) => block.id));

  const addEdge = (from: string, to: string | undefined): void => {
    if (!to || !blockIds.has(to)) {
      return;
    }

    const alreadyExists = edges.some(
      (edge) => edge.from === from && edge.to === to,
    );

    if (!alreadyExists) {
      edges.push({ from, to });
    }
  };

  for (let i = 0; i < blocks.length; i++) {
    const currentBlock = blocks[i];
    const nextBlock = blocks[i + 1];

    if (!currentBlock) {
      continue;
    }

    const lastInstruction =
      currentBlock.instructions[
        currentBlock.instructions.length - 1
      ];

    if (!lastInstruction) {
      continue;
    }

    // Unconditional jump: connect only to its target.
    if (lastInstruction.type === "Jump") {
      addEdge(
        currentBlock.id,
        labelToBlock.get(lastInstruction.target),
      );
      continue;
    }

    // Conditional branch: connect to both possible targets.
    if (lastInstruction.type === "Branch") {
      addEdge(
        currentBlock.id,
        labelToBlock.get(lastInstruction.trueTarget),
      );

      addEdge(
        currentBlock.id,
        labelToBlock.get(lastInstruction.falseTarget),
      );
      continue;
    }

    // Return terminates execution; there is no outgoing edge.
    if (lastInstruction.type === "Return") {
      continue;
    }

    // Ordinary block: execution continues into the next block.
    if (nextBlock) {
      addEdge(currentBlock.id, nextBlock.id);
    }
  }

  const predecessors: Record<string, string[]> = {};
  const successors: Record<string, string[]> = {};
  for (const block of blocks) {
    predecessors[block.id] = [];
    successors[block.id] = [];
  }

  for (const edge of edges) {
    successors[edge.from]?.push(edge.to);
    predecessors[edge.to]?.push(edge.from);
  }

  const entryBlockId = blocks[0]?.id ?? null;
  const reachable = new Set<string>();
  const pending = entryBlockId ? [entryBlockId] : [];

  while (pending.length > 0) {
    const blockId = pending.pop();
    if (!blockId || reachable.has(blockId)) {
      continue;
    }

    reachable.add(blockId);
    pending.push(...(successors[blockId] ?? []));
  }

  const reachableBlockIds = blocks
    .map((block) => block.id)
    .filter((blockId) => reachable.has(blockId));
  const unreachableBlockIds = blocks
    .map((block) => block.id)
    .filter((blockId) => !reachable.has(blockId));
  const exitBlockIds = blocks
    .map((block) => block.id)
    .filter((blockId) => (successors[blockId] ?? []).length === 0);

  const graph = {
    entryBlockId,
    blocks,
    edges,
  } as ControlFlowGraph;

  Object.defineProperties(graph, {
    exitBlockIds: {
      value: exitBlockIds,
      enumerable: false,
      configurable: true,
    },
    predecessors: {
      value: predecessors,
      enumerable: false,
      configurable: true,
    },
    successors: {
      value: successors,
      enumerable: false,
      configurable: true,
    },
    reachableBlockIds: {
      value: reachableBlockIds,
      enumerable: false,
      configurable: true,
    },
    unreachableBlockIds: {
      value: unreachableBlockIds,
      enumerable: false,
      configurable: true,
    },
  });

  return graph;
}

export function getPredecessors(
  graph: ControlFlowGraph,
  blockId: string,
): string[] {
  return [...(graph.predecessors[blockId] ?? [])];
}

export function getSuccessors(
  graph: ControlFlowGraph,
  blockId: string,
): string[] {
  return [...(graph.successors[blockId] ?? [])];
}

export function computeReachability(
  graph: ControlFlowGraph,
): Set<string> {
  return new Set(graph.reachableBlockIds);
}

export function findUnreachableBlocks(
  graph: ControlFlowGraph,
): string[] {
  return [...graph.unreachableBlockIds];
}

export function validateCFG(
  graph: ControlFlowGraph,
): string[] {
  const errors: string[] = [];
  const blocksById = new Map(
    graph.blocks.map((block) => [block.id, block]),
  );
  const labels = new Map<string, string>();

  if (new Set(blocksById.keys()).size !== graph.blocks.length) {
    errors.push("CFG contains duplicate block identifiers.");
  }

  if (graph.entryBlockId !== (graph.blocks[0]?.id ?? null)) {
    errors.push("CFG entry block does not match the first block.");
  }

  for (const block of graph.blocks) {
    if (block.instructions.length === 0) {
      errors.push(`Block "${block.id}" is empty.`);
      continue;
    }

    if (
      block.instructions
        .slice(0, -1)
        .some(
          (instruction) =>
            instruction.type === "Return" ||
            instruction.type === "Jump" ||
            instruction.type === "Branch",
        )
    ) {
      errors.push(`Block "${block.id}" contains instructions after a terminator.`);
    }

    for (const instruction of block.instructions) {
      if (instruction.type !== "Label") {
        continue;
      }

      if (labels.has(instruction.name)) {
        errors.push(`Label "${instruction.name}" is defined more than once.`);
      } else {
        labels.set(instruction.name, block.id);
      }
    }
  }

  const expectedEdges: CFGEdge[] = [];
  const addExpectedEdge = (from: string, to: string | undefined): void => {
    if (
      to &&
      blocksById.has(to) &&
      !expectedEdges.some((edge) => edge.from === from && edge.to === to)
    ) {
      expectedEdges.push({ from, to });
    }
  };

  for (let index = 0; index < graph.blocks.length; index++) {
    const block = graph.blocks[index];
    if (!block) {
      continue;
    }

    const terminator = block.instructions.at(-1);
    if (terminator?.type === "Jump") {
      const target = labels.get(terminator.target);
      if (!target) {
        errors.push(`Jump references undefined label "${terminator.target}".`);
      }
      addExpectedEdge(block.id, target);
    } else if (terminator?.type === "Branch") {
      for (const targetName of [
        terminator.trueTarget,
        terminator.falseTarget,
      ]) {
        const target = labels.get(targetName);
        if (!target) {
          errors.push(`Branch references undefined label "${targetName}".`);
        }
        addExpectedEdge(block.id, target);
      }
    } else if (terminator?.type !== "Return") {
      addExpectedEdge(block.id, graph.blocks[index + 1]?.id);
    }
  }

  const edgeKey = (edge: CFGEdge): string => `${edge.from}\u0000${edge.to}`;
  const expected = new Set(expectedEdges.map(edgeKey));
  const actual = new Set(graph.edges.map(edgeKey));

  if (actual.size !== graph.edges.length) {
    errors.push("CFG contains duplicate edges.");
  }

  for (const edge of graph.edges) {
    if (!blocksById.has(edge.from)) {
      errors.push(`Edge references unknown source block "${edge.from}".`);
    }
    if (!blocksById.has(edge.to)) {
      errors.push(`Edge references unknown target block "${edge.to}".`);
    }
    if (!expected.has(edgeKey(edge))) {
      errors.push(`CFG contains unexpected edge "${edge.from}" -> "${edge.to}".`);
    }
  }

  for (const edge of expectedEdges) {
    if (!actual.has(edgeKey(edge))) {
      errors.push(`CFG is missing edge "${edge.from}" -> "${edge.to}".`);
    }
  }

  for (const block of graph.blocks) {
    const expectedPredecessors = graph.edges
      .filter((edge) => edge.to === block.id)
      .map((edge) => edge.from);
    const expectedSuccessors = graph.edges
      .filter((edge) => edge.from === block.id)
      .map((edge) => edge.to);

    if (!sameMembers(graph.predecessors[block.id] ?? [], expectedPredecessors)) {
      errors.push(`Predecessors for block "${block.id}" do not match its edges.`);
    }
    if (!sameMembers(graph.successors[block.id] ?? [], expectedSuccessors)) {
      errors.push(`Successors for block "${block.id}" do not match its edges.`);
    }
  }

  const reachable = new Set<string>();
  const pending = graph.entryBlockId ? [graph.entryBlockId] : [];
  while (pending.length > 0) {
    const blockId = pending.pop();
    if (!blockId || reachable.has(blockId) || !blocksById.has(blockId)) {
      continue;
    }
    reachable.add(blockId);
    pending.push(
      ...graph.edges
        .filter((edge) => edge.from === blockId)
        .map((edge) => edge.to),
    );
  }
  const expectedReachable = graph.blocks
    .map((block) => block.id)
    .filter((blockId) => reachable.has(blockId));
  const expectedUnreachable = graph.blocks
    .map((block) => block.id)
    .filter((blockId) => !reachable.has(blockId));
  const expectedExits = graph.blocks
    .map((block) => block.id)
    .filter(
      (blockId) => !graph.edges.some((edge) => edge.from === blockId),
    );
  if (!sameSequence(graph.reachableBlockIds, expectedReachable)) {
    errors.push("CFG reachable-block metadata does not match its edges.");
  }
  if (!sameSequence(graph.unreachableBlockIds, expectedUnreachable)) {
    errors.push("CFG unreachable-block metadata does not match its edges.");
  }
  if (!sameSequence(graph.exitBlockIds, expectedExits)) {
    errors.push("CFG exit-block metadata does not match its edges.");
  }

  return errors;
}

function sameMembers(left: string[], right: string[]): boolean {
  const leftSet = new Set(left);
  return (
    left.length === right.length &&
    leftSet.size === left.length &&
    left.every((value) => right.includes(value))
  );
}

function sameSequence(left: string[], right: string[]): boolean {
  return left.length === right.length &&
    left.every((value, index) => value === right[index]);
}
