import type { Comparison, Instruction, JIRProgram } from "../jir/instruction.js";
import { buildCFG, type ControlFlowGraph } from "../cfg/cfg.js";

export interface CFGSimplificationResult {
  program: JIRProgram;
  appliedRules: string[];
}

function evaluateComparison(
  comparison: Comparison,
): boolean | undefined {
  if (
    comparison.left.type !== "Constant" ||
    comparison.right.type !== "Constant"
  ) {
    return undefined;
  }

  const { left, right } = comparison;
  switch (comparison.operator) {
    case "==":
      return left.value === right.value;
    case "!=":
      return left.value !== right.value;
    case "<":
      return left.value < right.value;
    case ">":
      return left.value > right.value;
    case "<=":
      return left.value <= right.value;
    case ">=":
      return left.value >= right.value;
  }
}

function getLabelBlocks(graph: ControlFlowGraph): Map<string, string> {
  const labels = new Map<string, string>();
  for (const block of graph.blocks) {
    for (const instruction of block.instructions) {
      if (instruction.type === "Label") {
        labels.set(instruction.name, block.id);
      }
    }
  }
  return labels;
}

export function simplifyCFG(
  program: JIRProgram,
): CFGSimplificationResult {
  if (program.instructions.some((instruction) => instruction.type === "Phi")) {
    return {
      program: { instructions: [...program.instructions] },
      appliedRules: [],
    };
  }

  const initialGraph = buildCFG(program.instructions);
  let changed = false;
  const rewritten = initialGraph.blocks.flatMap((block) =>
    block.instructions.map((instruction): Instruction => {
      if (instruction.type !== "Branch") {
        return instruction;
      }

      const condition = evaluateComparison(instruction.condition);
      if (condition !== undefined) {
        changed = true;
        return {
          type: "Jump",
          target: condition ? instruction.trueTarget : instruction.falseTarget,
        };
      }

      if (instruction.trueTarget === instruction.falseTarget) {
        changed = true;
        return { type: "Jump", target: instruction.trueTarget };
      }

      return instruction;
    }),
  );

  const rewrittenGraph = buildCFG(rewritten);
  const reachableInstructions = rewrittenGraph.blocks
    .filter((block) =>
      rewrittenGraph.reachableBlockIds.includes(block.id),
    )
    .flatMap((block) => block.instructions);
  if (reachableInstructions.length !== rewritten.length) {
    changed = true;
  }

  const prunedGraph = buildCFG(reachableInstructions);
  const labelBlocks = getLabelBlocks(prunedGraph);
  const simplified: Instruction[] = [];

  for (let index = 0; index < prunedGraph.blocks.length; index++) {
    const block = prunedGraph.blocks[index];
    if (!block) {
      continue;
    }
    const nextBlock = prunedGraph.blocks[index + 1];
    const terminator = block.instructions.at(-1);
    const jumpCanFallThrough =
      terminator?.type === "Jump" &&
      nextBlock !== undefined &&
      labelBlocks.get(terminator.target) === nextBlock.id;

    if (jumpCanFallThrough) {
      changed = true;
      simplified.push(...block.instructions.slice(0, -1));
    } else {
      simplified.push(...block.instructions);
    }
  }

  return {
    program: { instructions: simplified },
    appliedRules: changed ? ["cfg-simplification"] : [],
  };
}
