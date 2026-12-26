import type {
  Instruction,
  JIRProgram,
  Operand,
  PhiIncoming,
} from "../jir/instruction.js";
import { buildCFG, validateCFG } from "../cfg/cfg.js";
import {
  buildDominatorTree,
  computeDominanceFrontier,
  computeDominators,
} from "../cfg/dominators.js";
import { analyzeLiveness } from "../cfg/dataFlow.js";

export interface SSAPhiNode {
  blockId: string;
  result: string;
  incoming: PhiIncoming[];
}

export interface SSAProgram extends JIRProgram {
  variableVersions: Map<string, string>;
  phiNodes: SSAPhiNode[];
}

export interface SSADestructionResult {
  program: JIRProgram;
  copyCount: number;
  splitBlockCount: number;
}

function getDefinition(instruction: Instruction): string | undefined {
  if (instruction.type === "Assign") {
    return instruction.variable;
  }
  if (instruction.type === "Binary" || instruction.type === "Phi") {
    return instruction.result;
  }
  return undefined;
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
      return [instruction.condition.left, instruction.condition.right];
    case "Phi":
      return instruction.incoming.map((incoming) => incoming.value);
    case "Label":
    case "Jump":
      return [];
  }
}

function mapOperands(
  instruction: Instruction,
  rename: (operand: Operand) => Operand,
): Instruction {
  switch (instruction.type) {
    case "Assign":
      return { ...instruction, value: rename(instruction.value) };
    case "Binary":
      return {
        ...instruction,
        left: rename(instruction.left),
        right: rename(instruction.right),
      };
    case "Return":
      return { ...instruction, value: rename(instruction.value) };
    case "Branch":
      return {
        ...instruction,
        condition: {
          ...instruction.condition,
          left: rename(instruction.condition.left),
          right: rename(instruction.condition.right),
        },
      };
    case "Phi":
      return {
        ...instruction,
        incoming: instruction.incoming.map((incoming) => ({
          ...incoming,
          value: rename(incoming.value),
        })),
      };
    case "Label":
    case "Jump":
      return instruction;
  }
}

export function buildSSA(program: JIRProgram): SSAProgram {
  let cfg = buildCFG(program.instructions);
  let cfgErrors = validateCFG(cfg);
  if (cfgErrors.length > 0) {
    throw new Error(`Cannot construct SSA: ${cfgErrors.join(" ")}`);
  }

  if (cfg.unreachableBlockIds.length > 0) {
    const reachableBlocks = new Set(cfg.reachableBlockIds);
    const reachableInstructions = cfg.blocks
      .filter((block) => reachableBlocks.has(block.id))
      .flatMap((block) => block.instructions);
    program = { instructions: reachableInstructions };
    cfg = buildCFG(program.instructions);
    cfgErrors = validateCFG(cfg);
    if (cfgErrors.length > 0) {
      throw new Error(
        `Cannot construct SSA after unreachable-code removal: ${cfgErrors.join(" ")}`,
      );
    }
    if (cfg.unreachableBlockIds.length > 0) {
      throw new Error(
        "Cannot construct SSA because unreachable code remains after pruning.",
      );
    }
  }

  if (program.instructions.some((instruction) => instruction.type === "Phi")) {
    throw new Error(
      "Cannot construct SSA from a program that already contains phi nodes.",
    );
  }

  const definitionBlocks = new Map<string, Set<string>>();
  for (const block of cfg.blocks) {
    for (const instruction of block.instructions) {
      const variable = getDefinition(instruction);
      if (variable) {
        const blocks = definitionBlocks.get(variable) ?? new Set<string>();
        blocks.add(block.id);
        definitionBlocks.set(variable, blocks);
      }
    }
  }

  const { liveIn } = analyzeLiveness(cfg);
  const frontier = computeDominanceFrontier(cfg);
  const phiPlacements = new Map<string, Set<string>>();

  for (const [variable, definingBlocks] of definitionBlocks) {
    const worklist = [...definingBlocks];
    const visited = new Set(definingBlocks);
    const placements = new Set<string>();

    while (worklist.length > 0) {
      const blockId = worklist.pop();
      if (!blockId) {
        continue;
      }

      for (const joinBlock of frontier.get(blockId) ?? []) {
        if (!liveIn.get(joinBlock)?.has(variable) || placements.has(joinBlock)) {
          continue;
        }

        placements.add(joinBlock);
        if (!visited.has(joinBlock)) {
          visited.add(joinBlock);
          worklist.push(joinBlock);
        }
      }
    }

    phiPlacements.set(variable, placements);
  }

  const counters = new Map<string, number>();
  const latestVersions = new Map<string, string>();
  const usedNames = new Set<string>();
  for (const instruction of program.instructions) {
    const variable = getDefinition(instruction);
    if (variable) {
      usedNames.add(variable);
    }
    for (const operand of getOperands(instruction)) {
      if (operand.type === "Variable") {
        usedNames.add(operand.name);
      }
    }
  }

  const stacks = new Map<string, string[]>();
  const freshVersion = (variable: string): string => {
    let version = counters.get(variable) ?? 0;
    let name: string;
    do {
      version++;
      name = `${variable}#${version}`;
    } while (usedNames.has(name));

    counters.set(variable, version);
    latestVersions.set(variable, name);
    usedNames.add(name);
    const stack = stacks.get(variable) ?? [];
    stack.push(name);
    stacks.set(variable, stack);
    return name;
  };

  const currentVersion = (variable: string, blockId: string): string => {
    const version = stacks.get(variable)?.at(-1);
    if (!version) {
      throw new Error(
        `Cannot construct SSA: variable "${variable}" is undefined at block "${blockId}".`,
      );
    }
    return version;
  };

  const blockPhis = new Map<
    string,
    Array<{ variable: string; phi: SSAPhiNode }>
  >();
  for (const block of cfg.blocks) {
    const entries = [...phiPlacements]
      .filter(([, blocks]) => blocks.has(block.id))
      .map(([variable]) => variable)
      .sort()
      .map((variable) => ({
        variable,
        phi: {
          blockId: block.id,
          result: "",
          incoming: [] as PhiIncoming[],
        },
      }));
    blockPhis.set(block.id, entries);
  }

  const renamedBlocks = new Map<string, Instruction[]>();
  const renameBlock = (blockId: string): void => {
    const block = cfg.blocks.find((candidate) => candidate.id === blockId);
    if (!block) {
      throw new Error(`Dominator tree references unknown block "${blockId}".`);
    }

    const pushedVariables: string[] = [];
    const phis = blockPhis.get(blockId) ?? [];
    const phiInstructions: Instruction[] = [];

    for (const { variable, phi } of phis) {
      phi.result = freshVersion(variable);
      pushedVariables.push(variable);
      phiInstructions.push({
        type: "Phi",
        result: phi.result,
        incoming: phi.incoming,
      });
    }

    const renamed: Instruction[] = [];
    for (const instruction of block.instructions) {
      if (instruction.type === "Label") {
        renamed.push(instruction);
        continue;
      }

      const mapped = mapOperands(instruction, (operand) => {
        if (operand.type !== "Variable") {
          return operand;
        }
        return {
          type: "Variable",
          name: currentVersion(operand.name, blockId),
        };
      });

      const variable = getDefinition(instruction);
      if (!variable) {
        renamed.push(mapped);
        continue;
      }

      const result = freshVersion(variable);
      pushedVariables.push(variable);
      if (mapped.type === "Assign") {
        renamed.push({ ...mapped, variable: result });
      } else if (mapped.type === "Binary") {
        renamed.push({ ...mapped, result });
      } else {
        throw new Error("Unexpected phi instruction during SSA renaming.");
      }
    }

    const firstNonLabel = renamed.findIndex(
      (instruction) => instruction.type !== "Label",
    );
    if (firstNonLabel === -1) {
      renamed.push(...phiInstructions);
    } else {
      renamed.splice(firstNonLabel, 0, ...phiInstructions);
    }
    renamedBlocks.set(blockId, renamed);

    for (const successor of cfg.successors[blockId] ?? []) {
      for (const { variable, phi } of blockPhis.get(successor) ?? []) {
        phi.incoming.push({
          blockId,
          value: {
            type: "Variable",
            name: currentVersion(variable, blockId),
          },
        });
      }
    }

    for (const child of buildTreeChildren.get(blockId) ?? []) {
      renameBlock(child);
    }

    for (let index = pushedVariables.length - 1; index >= 0; index--) {
      const variable = pushedVariables[index];
      if (!variable) {
        continue;
      }
      const stack = stacks.get(variable);
      stack?.pop();
      if (stack?.length === 0) {
        stacks.delete(variable);
      }
    }
  };

  const dominatorTree = buildDominatorTree(cfg);
  const buildTreeChildren = dominatorTree.children;

  for (const root of dominatorTree.rootBlockIds) {
    if (cfg.reachableBlockIds.includes(root)) {
      renameBlock(root);
    }
  }

  const instructions = cfg.blocks.flatMap(
    (block) => renamedBlocks.get(block.id) ?? [],
  );

  return {
    instructions,
    variableVersions: latestVersions,
    phiNodes: [...blockPhis.values()].flatMap((entries) =>
      entries.map(({ phi }) => phi),
    ),
  };
}

export function destroySSA(
  program: JIRProgram,
  options: { coalesceCopies?: boolean } = {},
): SSADestructionResult {
  const errors = validateSSA(program);
  if (errors.length > 0) {
    throw new Error(`Cannot destroy SSA: ${errors.join(" ")}`);
  }

  const graph = buildCFG(program.instructions);
  const blockByLabel = new Map<string, string>();
  for (const block of graph.blocks) {
    const label = block.instructions.find(
      (instruction) => instruction.type === "Label",
    );
    if (label?.type === "Label") {
      blockByLabel.set(label.name, block.id);
    }
  }

  const splitCountByEdge = new Map<string, number>();
  const splitBlocks = new Map<string, Instruction[]>();
  const edgeSplitLabels = new Map<string, string>();
  let copyCount = 0;
  let splitBlockCount = 0;

  const getBlockLabel = (blockId: string): string | undefined =>
    [...blockByLabel].find(([, id]) => id === blockId)?.[0];

  for (const block of graph.blocks) {
    for (const instruction of block.instructions) {
      if (instruction.type !== "Phi") {
        continue;
      }

      for (const incoming of instruction.incoming) {
        const edgeKey = `${incoming.blockId}\u0000${block.id}`;
        let splitLabel = edgeSplitLabels.get(edgeKey);
        if (!splitLabel) {
          splitBlockCount++;
          splitLabel = `SSA_DESTROY_${splitBlockCount}`;
          edgeSplitLabels.set(edgeKey, splitLabel);
          splitCountByEdge.set(edgeKey, 0);
          splitBlocks.set(splitLabel, [
            { type: "Label", name: splitLabel },
          ]);
        }

        const split = splitBlocks.get(splitLabel);
        if (split) {
          split.push({
            type: "Assign",
            variable: instruction.result,
            value: incoming.value,
          });
          copyCount++;
          splitCountByEdge.set(
            edgeKey,
            (splitCountByEdge.get(edgeKey) ?? 0) + 1,
          );
        }
      }
    }
  }

  if (splitBlockCount === 0) {
    const phiFree = program.instructions.filter(
      (instruction) => instruction.type !== "Phi",
    );
    return {
      program: {
        instructions: options.coalesceCopies
          ? coalesceDestructedCopies({ instructions: phiFree }).instructions
          : phiFree,
      },
      copyCount: 0,
      splitBlockCount: 0,
    };
  }

  const rewritten: Instruction[] = [];

  for (const block of graph.blocks) {
    for (const instruction of block.instructions) {
      if (instruction.type === "Phi") {
        continue;
      }

      if (
        instruction.type === "Jump" ||
        instruction.type === "Branch"
      ) {
        const remapTarget = (target: string): string => {
          const targetBlockId = blockByLabel.get(target);
          if (!targetBlockId) {
            return target;
          }
          const edgeKey = `${block.id}\u0000${targetBlockId}`;
          return edgeSplitLabels.get(edgeKey) ?? target;
        };

        if (instruction.type === "Jump") {
          rewritten.push({
            ...instruction,
            target: remapTarget(instruction.target),
          });
        } else {
          rewritten.push({
            ...instruction,
            trueTarget: remapTarget(instruction.trueTarget),
            falseTarget: remapTarget(instruction.falseTarget),
          });
        }
        continue;
      }

      rewritten.push(instruction);
    }

    const successorIds = graph.successors[block.id] ?? [];
    if (successorIds.length === 1) {
      const successorId = successorIds[0];
      if (successorId) {
        const edgeKey = `${block.id}\u0000${successorId}`;
        const splitLabel = edgeSplitLabels.get(edgeKey);
        if (
          splitLabel &&
          block.instructions.at(-1)?.type !== "Return" &&
          block.instructions.at(-1)?.type !== "Jump" &&
          block.instructions.at(-1)?.type !== "Branch"
        ) {
          rewritten.push({
            type: "Jump",
            target: splitLabel,
          });
        }
      }
    }
  }

  for (const [splitLabel, instructions] of splitBlocks) {
    const splitEdge = [...edgeSplitLabels].find(([, label]) => label === splitLabel);
    const targetBlockId = splitEdge
      ? splitEdge[0].split("\u0000")[1]
      : undefined;
    const targetLabel = targetBlockId
      ? getBlockLabel(targetBlockId)
      : undefined;
    if (targetLabel) {
      instructions.push({
        type: "Jump",
        target: targetLabel,
      });
    }
    const targetIndex = rewritten.findIndex((instruction) =>
      instruction.type === "Label" &&
      instruction.name === targetLabel,
    );
    if (targetIndex >= 0) {
      rewritten.splice(targetIndex, 0, ...instructions);
    } else {
      rewritten.push(...instructions);
    }
  }

  const destroyed = { instructions: rewritten };
  return {
    program: options.coalesceCopies
      ? coalesceDestructedCopies(destroyed)
      : destroyed,
    copyCount,
    splitBlockCount,
  };
}

export function coalesceDestructedCopies(
  program: JIRProgram,
): JIRProgram {
  const instructions: Instruction[] = [];
  for (const instruction of program.instructions) {
    const previous = instructions.at(-1);
    if (
      instruction.type === "Assign" &&
      previous?.type === "Assign" &&
      previous.variable === instruction.variable
    ) {
      instructions[instructions.length - 1] = instruction;
      continue;
    }
    instructions.push(instruction);
  }
  return { instructions };
}

export function validateSSA(program: JIRProgram): string[] {
  const errors: string[] = [];
  const graph = buildCFG(program.instructions);
  errors.push(...validateCFG(graph));

  const definitions = new Map<
    string,
    { blockId: string; instructionIndex: number }
  >();
  const blockEndIndex = new Map<string, number>();
  let instructionIndex = 0;

  for (const block of graph.blocks) {
    for (const instruction of block.instructions) {
      const variable = getDefinition(instruction);
      if (variable) {
        if (definitions.has(variable)) {
          errors.push(`SSA value "${variable}" is defined more than once.`);
        } else {
          definitions.set(variable, {
            blockId: block.id,
            instructionIndex,
          });
        }
      }
      blockEndIndex.set(block.id, instructionIndex);
      instructionIndex++;
    }
  }

  const dominators = computeDominators(graph);
  const checkUse = (
    operand: Operand,
    useBlockId: string,
    useIndex: number,
    edgePredecessor?: string,
  ): void => {
    if (operand.type !== "Variable") {
      return;
    }

    const definition = definitions.get(operand.name);
    if (!definition) {
      errors.push(`SSA use of "${operand.name}" has no definition.`);
      return;
    }

    const targetBlock = edgePredecessor ?? useBlockId;
    if (!dominators.get(targetBlock)?.has(definition.blockId)) {
      errors.push(
        `Definition of "${operand.name}" does not dominate its use in block "${targetBlock}".`,
      );
      return;
    }

    if (
      edgePredecessor &&
      definition.blockId === edgePredecessor &&
      definition.instructionIndex > (blockEndIndex.get(edgePredecessor) ?? -1)
    ) {
      errors.push(
        `Definition of "${operand.name}" does not reach the end of predecessor "${edgePredecessor}".`,
      );
    } else if (
      !edgePredecessor &&
      definition.blockId === useBlockId &&
      definition.instructionIndex >= useIndex
    ) {
      errors.push(
        `Definition of "${operand.name}" does not precede its use in block "${useBlockId}".`,
      );
    }
  };

  instructionIndex = 0;
  for (const block of graph.blocks) {
    let sawNonPhi = false;
    for (const instruction of block.instructions) {
      if (instruction.type === "Label") {
        instructionIndex++;
        continue;
      }

      if (instruction.type === "Phi") {
        if (sawNonPhi) {
          errors.push(
            `Phi "${instruction.result}" in block "${block.id}" is not at the beginning of the block.`,
          );
        }
        const expectedPredecessors = graph.predecessors[block.id] ?? [];
        const incomingPredecessors = instruction.incoming.map(
          (incoming) => incoming.blockId,
        );

        if (
          expectedPredecessors.length === 0 ||
          incomingPredecessors.length !== expectedPredecessors.length ||
          new Set(incomingPredecessors).size !== incomingPredecessors.length ||
          expectedPredecessors.some(
            (predecessor) => !incomingPredecessors.includes(predecessor),
          )
        ) {
          errors.push(
            `Phi "${instruction.result}" in block "${block.id}" must have exactly one incoming value per predecessor.`,
          );
        }

        for (const incoming of instruction.incoming) {
          if (!expectedPredecessors.includes(incoming.blockId)) {
            errors.push(
              `Phi "${instruction.result}" has an incoming value from non-predecessor "${incoming.blockId}".`,
            );
          } else {
            checkUse(
              incoming.value,
              block.id,
              instructionIndex,
              incoming.blockId,
            );
          }
        }
      } else {
        sawNonPhi = true;
        for (const operand of getOperands(instruction)) {
          checkUse(operand, block.id, instructionIndex);
        }
      }
      instructionIndex++;
    }
  }

  return errors;
}
