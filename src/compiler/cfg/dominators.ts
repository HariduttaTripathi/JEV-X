import {
  validateCFG,
  type ControlFlowGraph,
} from "./cfg.js";

export interface DominatorTree {
  rootBlockIds: string[];
  children: Map<string, string[]>;
  immediateDominators: Map<string, string | null>;
}

function intersect(
  left: Set<string>,
  right: Set<string>,
): Set<string> {
  return new Set([...left].filter((blockId) => right.has(blockId)));
}

function equalSets(
  left: Set<string>,
  right: Set<string>,
): boolean {
  return left.size === right.size && [...left].every((value) => right.has(value));
}

function assertValidCFG(graph: ControlFlowGraph): void {
  const errors = validateCFG(graph);
  if (errors.length > 0) {
    throw new Error(`Cannot analyze invalid CFG: ${errors.join(" ")}`);
  }
}

export function computeDominators(
  graph: ControlFlowGraph,
): Map<string, Set<string>> {
  assertValidCFG(graph);
  const dominators = new Map<string, Set<string>>();
  const reachable = new Set(graph.reachableBlockIds);
  const entry = graph.entryBlockId;

  for (const block of graph.blocks) {
    dominators.set(
      block.id,
      reachable.has(block.id)
        ? new Set(block.id === entry ? [block.id] : reachable)
        : new Set([block.id]),
    );
  }

  if (!entry || !reachable.has(entry)) {
    return dominators;
  }

  let changed = true;
  while (changed) {
    changed = false;

    for (const block of graph.blocks) {
      if (block.id === entry || !reachable.has(block.id)) {
        continue;
      }

      const predecessors = (graph.predecessors[block.id] ?? []).filter(
        (predecessor) => reachable.has(predecessor),
      );
      let next = predecessors.length > 0
        ? new Set(dominators.get(predecessors[0]!) ?? [])
        : new Set<string>();

      for (const predecessor of predecessors.slice(1)) {
        next = intersect(next, dominators.get(predecessor) ?? new Set());
      }
      next.add(block.id);

      if (!equalSets(next, dominators.get(block.id) ?? new Set())) {
        dominators.set(block.id, next);
        changed = true;
      }
    }
  }

  return dominators;
}

export function computeImmediateDominators(
  graph: ControlFlowGraph,
): Map<string, string | null> {
  const dominators = computeDominators(graph);
  const reachable = new Set(graph.reachableBlockIds);
  const result = new Map<string, string | null>();

  for (const block of graph.blocks) {
    if (!reachable.has(block.id)) {
      continue;
    }

    if (block.id === graph.entryBlockId) {
      result.set(block.id, null);
      continue;
    }

    const strictDominators = [...(dominators.get(block.id) ?? [])]
      .filter((candidate) => candidate !== block.id);

    const immediate = strictDominators.find((candidate) =>
      strictDominators.every(
        (other) =>
          other === candidate ||
          dominators.get(candidate)?.has(other) === true,
      ),
    );

    result.set(block.id, immediate ?? null);
  }

  return result;
}

export function buildDominatorTree(
  graph: ControlFlowGraph,
): DominatorTree {
  const immediateDominators = computeImmediateDominators(graph);
  const children = new Map<string, string[]>();
  const rootBlockIds: string[] = [];
  const reachable = new Set(graph.reachableBlockIds);

  for (const block of graph.blocks) {
    if (reachable.has(block.id)) {
      children.set(block.id, []);
    }
  }

  for (const [blockId, parentId] of immediateDominators) {
    if (parentId === null) {
      rootBlockIds.push(blockId);
    } else {
      children.get(parentId)?.push(blockId);
    }
  }

  return { rootBlockIds, children, immediateDominators };
}

export function computeDominanceFrontier(
  graph: ControlFlowGraph,
): Map<string, string[]> {
  const dominators = computeDominators(graph);
  const reachable = new Set(graph.reachableBlockIds);
  const frontier = new Map<string, Set<string>>();

  for (const block of graph.blocks) {
    frontier.set(block.id, new Set());
  }

  for (const candidate of graph.blocks) {
    if (!reachable.has(candidate.id)) {
      continue;
    }

    for (const predecessor of graph.predecessors[candidate.id] ?? []) {
      if (!reachable.has(predecessor)) {
        continue;
      }

      for (const dominator of dominators.get(predecessor) ?? []) {
        const strictlyDominatesCandidate =
          dominator !== candidate.id &&
          dominators.get(candidate.id)?.has(dominator) === true;

        if (!strictlyDominatesCandidate) {
          frontier.get(dominator)?.add(candidate.id);
        }
      }
    }
  }

  return new Map(
    [...frontier].map(([blockId, blocks]) => [blockId, [...blocks]]),
  );
}
