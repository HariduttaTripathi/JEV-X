import type { Instruction, Operand } from "../jir/instruction.js";
import { buildCFG, type ControlFlowGraph } from "./cfg.js";

export interface DefinitionRecord {
  instructionIndex: number;
  blockId: string;
  variable: string;
}

export interface UseRecord {
  instructionIndex: number;
  blockId: string;
  variable: string;
  predecessorBlockId?: string;
}

export interface UseDefAnalysis {
  definitions: Map<string, DefinitionRecord[]>;
  uses: Map<string, UseRecord[]>;
  defUse: Map<number, UseRecord[]>;
  useDef: Map<number, number[]>;
  reachingDefinitionsIn: Map<string, Set<number>>;
  reachingDefinitionsOut: Map<string, Set<number>>;
  undefinedUses: UseRecord[];
  undefinedVariables: string[];
  multipleDefinitions: Map<string, DefinitionRecord[]>;
}

interface IndexedInstruction {
  instruction: Instruction;
  index: number;
  blockId: string;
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

function addDefinition(
  set: Set<number>,
  variable: string,
  instructionIndex: number,
  definitionsByIndex: Map<number, DefinitionRecord>,
): void {
  for (const [index, definition] of definitionsByIndex) {
    if (definition.variable === variable) {
      set.delete(index);
    }
  }
  const definition = definitionsByIndex.get(instructionIndex);
  if (definition?.variable === variable) {
    set.add(instructionIndex);
  }
}

function sameSet<T>(left: Set<T>, right: Set<T>): boolean {
  return left.size === right.size && [...left].every((item) => right.has(item));
}

function buildInstructionIndex(
  instructions: Instruction[],
  graph: ControlFlowGraph,
): Map<string, IndexedInstruction[]> {
  const result = new Map<string, IndexedInstruction[]>();
  let index = 0;

  for (const block of graph.blocks) {
    const entries = block.instructions.map((instruction) => ({
      instruction,
      index: index++,
      blockId: block.id,
    }));
    result.set(block.id, entries);
  }

  if (index !== instructions.length) {
    throw new Error("CFG block contents do not match the analyzed instructions.");
  }

  return result;
}

export function analyzeUseDef(
  instructions: Instruction[],
): UseDefAnalysis {
  const graph = buildCFG(instructions);
  const blockInstructions = buildInstructionIndex(instructions, graph);
  const definitions = new Map<string, DefinitionRecord[]>();
  const uses = new Map<string, UseRecord[]>();
  const allDefinitions = new Map<number, DefinitionRecord>();

  for (const entries of blockInstructions.values()) {
    for (const entry of entries) {
      const variable = getDefinition(entry.instruction);
      if (!variable) {
        continue;
      }

      const definition: DefinitionRecord = {
        instructionIndex: entry.index,
        blockId: entry.blockId,
        variable,
      };
      const records = definitions.get(variable) ?? [];
      records.push(definition);
      definitions.set(variable, records);
      allDefinitions.set(entry.index, definition);
    }
  }

  const gen = new Map<string, Set<number>>();
  const kill = new Map<string, Set<number>>();
  for (const [blockId, entries] of blockInstructions) {
    const blockGen = new Set<number>();
    const blockKill = new Set<number>();

    for (const entry of entries) {
      const variable = getDefinition(entry.instruction);
      if (!variable) {
        continue;
      }

      for (const priorIndex of blockGen) {
        if (allDefinitions.get(priorIndex)?.variable === variable) {
          blockGen.delete(priorIndex);
        }
      }
      blockGen.add(entry.index);
    }

    const blockDefinedVariables = new Set(
      [...blockGen].map(
        (definitionIndex) => allDefinitions.get(definitionIndex)!.variable,
      ),
    );
    for (const variable of blockDefinedVariables) {
      for (const definition of definitions.get(variable) ?? []) {
        if (!blockGen.has(definition.instructionIndex)) {
          blockKill.add(definition.instructionIndex);
        }
      }
    }

    gen.set(blockId, blockGen);
    kill.set(blockId, blockKill);
  }

  const reachingIn = new Map<string, Set<number>>();
  const reachingOut = new Map<string, Set<number>>();
  for (const block of graph.blocks) {
    reachingIn.set(block.id, new Set());
    reachingOut.set(block.id, new Set(gen.get(block.id)));
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const block of graph.blocks) {
      if (!graph.reachableBlockIds.includes(block.id)) {
        continue;
      }

      const nextIn = new Set<number>();
      for (const predecessor of graph.predecessors[block.id] ?? []) {
        if (!graph.reachableBlockIds.includes(predecessor)) {
          continue;
        }
        for (const definition of reachingOut.get(predecessor) ?? []) {
          nextIn.add(definition);
        }
      }

      const nextOut = new Set(nextIn);
      for (const definition of kill.get(block.id) ?? []) {
        nextOut.delete(definition);
      }
      for (const definition of gen.get(block.id) ?? []) {
        nextOut.add(definition);
      }

      if (
        !sameSet(nextIn, reachingIn.get(block.id) ?? new Set()) ||
        !sameSet(nextOut, reachingOut.get(block.id) ?? new Set())
      ) {
        reachingIn.set(block.id, nextIn);
        reachingOut.set(block.id, nextOut);
        changed = true;
      }
    }
  }

  const variables = new Set([
    ...definitions.keys(),
    ...instructions.flatMap((instruction) =>
      getOperands(instruction)
        .filter((operand) => operand.type === "Variable")
        .map((operand) => operand.name),
    ),
  ]);
  const definitelyIn = new Map<string, Set<string>>();
  const definitelyOut = new Map<string, Set<string>>();
  for (const block of graph.blocks) {
    const isReachable = graph.reachableBlockIds.includes(block.id);
    const initial = !isReachable ||
        block.id === graph.entryBlockId ||
        (graph.predecessors[block.id] ?? []).length === 0
      ? new Set<string>()
      : new Set(variables);
    definitelyIn.set(block.id, initial);
    definitelyOut.set(block.id, new Set(initial));
  }

  changed = true;
  while (changed) {
    changed = false;
    for (const block of graph.blocks) {
      const predecessors = graph.predecessors[block.id] ?? [];
      const reachablePredecessors = predecessors.filter((predecessor) =>
        graph.reachableBlockIds.includes(predecessor),
      );
      let nextIn = new Set<string>();
      if (
        graph.reachableBlockIds.includes(block.id) &&
        block.id !== graph.entryBlockId &&
        reachablePredecessors.length > 0
      ) {
        nextIn = new Set(definitelyOut.get(reachablePredecessors[0]!) ?? []);
        for (const predecessor of reachablePredecessors.slice(1)) {
          const predecessorOut = definitelyOut.get(predecessor) ?? new Set();
          nextIn = new Set(
            [...nextIn].filter((variable) => predecessorOut.has(variable)),
          );
        }
      } else if (!graph.reachableBlockIds.includes(block.id)) {
        const unreachablePredecessors = predecessors.filter(
          (predecessor) => !graph.reachableBlockIds.includes(predecessor),
        );
        if (unreachablePredecessors.length > 0) {
          nextIn = new Set(
            definitelyOut.get(unreachablePredecessors[0]!) ?? [],
          );
          for (const predecessor of unreachablePredecessors.slice(1)) {
            const predecessorOut = definitelyOut.get(predecessor) ?? new Set();
            nextIn = new Set(
              [...nextIn].filter((variable) =>
                predecessorOut.has(variable),
              ),
            );
          }
        }
      }

      const nextOut = new Set(nextIn);
      for (const entry of blockInstructions.get(block.id) ?? []) {
        const variable = getDefinition(entry.instruction);
        if (variable) {
          nextOut.add(variable);
        }
      }

      if (
        !sameSet(nextIn, definitelyIn.get(block.id) ?? new Set()) ||
        !sameSet(nextOut, definitelyOut.get(block.id) ?? new Set())
      ) {
        definitelyIn.set(block.id, nextIn);
        definitelyOut.set(block.id, nextOut);
        changed = true;
      }
    }
  }

  const defUse = new Map<number, UseRecord[]>();
  const useDef = new Map<number, number[]>();
  const undefinedUses: UseRecord[] = [];

  const recordUse = (
    record: UseRecord,
    reaching: Set<number>,
    definitelyDefined: Set<string>,
  ): void => {
    const records = uses.get(record.variable) ?? [];
    records.push(record);
    uses.set(record.variable, records);

    const reachingDefinitions = [...reaching]
      .filter(
        (index) => allDefinitions.get(index)?.variable === record.variable,
      )
      .sort((left, right) => left - right);
    useDef.set(record.instructionIndex, [
      ...new Set([
        ...(useDef.get(record.instructionIndex) ?? []),
        ...reachingDefinitions,
      ]),
    ]);

    for (const definitionIndex of reachingDefinitions) {
      const definitionUses = defUse.get(definitionIndex) ?? [];
      definitionUses.push(record);
      defUse.set(definitionIndex, definitionUses);
    }

    if (!definitelyDefined.has(record.variable)) {
      undefinedUses.push(record);
    }
  };

  for (const block of graph.blocks) {
    const entries = blockInstructions.get(block.id) ?? [];
    const reaching = new Set(reachingIn.get(block.id));
    const definitelyDefined = new Set(definitelyIn.get(block.id));

    for (const entry of entries) {
      if (entry.instruction.type === "Phi") {
        for (const incoming of entry.instruction.incoming) {
          if (incoming.value.type !== "Variable") {
            continue;
          }
          recordUse(
            {
              instructionIndex: entry.index,
              blockId: block.id,
              variable: incoming.value.name,
              predecessorBlockId: incoming.blockId,
            },
            new Set(reachingOut.get(incoming.blockId)),
            new Set(definitelyOut.get(incoming.blockId)),
          );
        }
      } else {
        for (const operand of getOperands(entry.instruction)) {
          if (operand.type === "Variable") {
            recordUse(
              {
                instructionIndex: entry.index,
                blockId: block.id,
                variable: operand.name,
              },
              reaching,
              definitelyDefined,
            );
          }
        }
      }

      const definition = getDefinition(entry.instruction);
      if (definition) {
        addDefinition(reaching, definition, entry.index, allDefinitions);
        definitelyDefined.add(definition);
      }
    }
  }

  const multipleDefinitions = new Map<string, DefinitionRecord[]>();
  for (const [variable, records] of definitions) {
    if (records.length > 1) {
      multipleDefinitions.set(variable, records);
    }
  }

  return {
    definitions,
    uses,
    defUse,
    useDef,
    reachingDefinitionsIn: reachingIn,
    reachingDefinitionsOut: reachingOut,
    undefinedUses,
    undefinedVariables: [...new Set(undefinedUses.map((use) => use.variable))],
    multipleDefinitions,
  };
}

export function detectUndefinedVariables(
  instructions: Instruction[],
): string[] {
  return analyzeUseDef(instructions).undefinedVariables;
}

export function detectMultipleDefinitions(
  instructions: Instruction[],
): Map<string, DefinitionRecord[]> {
  return analyzeUseDef(instructions).multipleDefinitions;
}
