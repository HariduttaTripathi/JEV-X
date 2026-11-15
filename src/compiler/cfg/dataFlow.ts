import type { Instruction, Operand } from "../jir/instruction.js";
import {
  buildCFG,
  type ControlFlowGraph,
  validateCFG,
} from "./cfg.js";

export interface BlockDataFlowSets<T> {
  in: Map<string, Set<T>>;
  out: Map<string, Set<T>>;
}

export interface LivenessAnalysis {
  liveIn: Map<string, Set<string>>;
  liveOut: Map<string, Set<string>>;
}

export interface AvailableExpression {
  operator: "+" | "-" | "*" | "/";
  left: Operand;
  right: Operand;
}

export interface AvailableExpressionsAnalysis {
  availableIn: Map<string, Set<string>>;
  availableOut: Map<string, Set<string>>;
  expressions: Map<string, AvailableExpression>;
}

function sameSet<T>(left: Set<T>, right: Set<T>): boolean {
  return left.size === right.size && [...left].every((item) => right.has(item));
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

function addOperandVariables(
  operands: Operand[],
  variables: Set<string>,
): void {
  for (const operand of operands) {
    if (operand.type === "Variable") {
      variables.add(operand.name);
    }
  }
}

function solveBackwardMayAnalysis<T>(
  graph: ControlFlowGraph,
  uses: Map<string, Set<T>>,
  definitions: Map<string, Set<T>>,
  edgeUses: Map<string, Map<string, Set<T>>> = new Map(),
): BlockDataFlowSets<T> {
  const liveIn = new Map<string, Set<T>>();
  const liveOut = new Map<string, Set<T>>();
  const reachable = new Set(graph.reachableBlockIds);

  for (const block of graph.blocks) {
    liveIn.set(block.id, new Set());
    liveOut.set(block.id, new Set());
  }

  let changed = true;
  while (changed) {
    changed = false;

    for (const block of [...graph.blocks].reverse()) {
      if (!reachable.has(block.id)) {
        continue;
      }

      const nextOut = new Set<T>();
      for (const successor of graph.successors[block.id] ?? []) {
        for (const value of liveIn.get(successor) ?? []) {
          nextOut.add(value);
        }
        for (const value of edgeUses.get(block.id)?.get(successor) ?? []) {
          nextOut.add(value);
        }
      }

      const nextIn = new Set(uses.get(block.id) ?? []);
      for (const value of nextOut) {
        if (!definitions.get(block.id)?.has(value)) {
          nextIn.add(value);
        }
      }

      if (
        !sameSet(nextIn, liveIn.get(block.id) ?? new Set()) ||
        !sameSet(nextOut, liveOut.get(block.id) ?? new Set())
      ) {
        liveIn.set(block.id, nextIn);
        liveOut.set(block.id, nextOut);
        changed = true;
      }
    }
  }

  return { in: liveIn, out: liveOut };
}

function transferForwardMust<T>(
  incoming: Set<T>,
  generated: Set<T>,
  killed: Set<T>,
): Set<T> {
  const outgoing = new Set(incoming);
  for (const value of killed) {
    outgoing.delete(value);
  }
  for (const value of generated) {
    outgoing.add(value);
  }
  return outgoing;
}

function solveForwardMustAnalysis<T>(
  graph: ControlFlowGraph,
  universe: Set<T>,
  generated: Map<string, Set<T>>,
  killed: Map<string, Set<T>>,
): BlockDataFlowSets<T> {
  const analysisIn = new Map<string, Set<T>>();
  const analysisOut = new Map<string, Set<T>>();
  const reachable = new Set(graph.reachableBlockIds);

  for (const block of graph.blocks) {
    const isReachable = reachable.has(block.id);
    const initialIn =
      isReachable && block.id !== graph.entryBlockId
        ? new Set(universe)
        : new Set<T>();
    analysisIn.set(block.id, initialIn);
    analysisOut.set(
      block.id,
      isReachable
        ? transferForwardMust(
            initialIn,
            generated.get(block.id) ?? new Set(),
            killed.get(block.id) ?? new Set(),
          )
        : new Set(),
    );
  }

  let changed = true;
  while (changed) {
    changed = false;

    for (const block of graph.blocks) {
      if (!reachable.has(block.id)) {
        continue;
      }

      let nextIn = new Set<T>();
      if (block.id !== graph.entryBlockId) {
        const predecessors = (graph.predecessors[block.id] ?? []).filter(
          (predecessor) => reachable.has(predecessor),
        );
        if (predecessors.length > 0) {
          nextIn = new Set(analysisOut.get(predecessors[0]!) ?? []);
          for (const predecessor of predecessors.slice(1)) {
            const predecessorOut = analysisOut.get(predecessor) ?? new Set();
            nextIn = new Set(
              [...nextIn].filter((value) => predecessorOut.has(value)),
            );
          }
        }
      }

      const nextOut = transferForwardMust(
        nextIn,
        generated.get(block.id) ?? new Set(),
        killed.get(block.id) ?? new Set(),
      );

      if (
        !sameSet(nextIn, analysisIn.get(block.id) ?? new Set()) ||
        !sameSet(nextOut, analysisOut.get(block.id) ?? new Set())
      ) {
        analysisIn.set(block.id, nextIn);
        analysisOut.set(block.id, nextOut);
        changed = true;
      }
    }
  }

  return { in: analysisIn, out: analysisOut };
}

export function analyzeLiveness(
  graph: ControlFlowGraph,
): LivenessAnalysis {
  const errors = validateCFG(graph);
  if (errors.length > 0) {
    throw new Error(`Cannot analyze invalid CFG: ${errors.join(" ")}`);
  }

  const uses = new Map<string, Set<string>>();
  const definitions = new Map<string, Set<string>>();
  const phiEdgeUses = new Map<string, Map<string, Set<string>>>();

  for (const block of graph.blocks) {
    const blockUses = new Set<string>();
    const blockDefinitions = new Set<string>();

    for (const instruction of block.instructions) {
      if (instruction.type === "Phi") {
        for (const incoming of instruction.incoming) {
          if (incoming.value.type !== "Variable") {
            continue;
          }
          const successors = phiEdgeUses.get(incoming.blockId) ?? new Map();
          const edgeValues = successors.get(block.id) ?? new Set<string>();
          edgeValues.add(incoming.value.name);
          successors.set(block.id, edgeValues);
          phiEdgeUses.set(incoming.blockId, successors);
        }
      } else {
        const operands =
          instruction.type === "Assign"
            ? [instruction.value]
            : instruction.type === "Binary"
              ? [instruction.left, instruction.right]
              : instruction.type === "Return"
                ? [instruction.value]
                : instruction.type === "Branch"
                  ? [
                      instruction.condition.left,
                      instruction.condition.right,
                    ]
                  : [];
        const usedBeforeDefinition = new Set<string>();
        addOperandVariables(operands, usedBeforeDefinition);
        for (const variable of usedBeforeDefinition) {
          if (!blockDefinitions.has(variable)) {
            blockUses.add(variable);
          }
        }
      }

      const variable = getDefinition(instruction);
      if (variable) {
        blockDefinitions.add(variable);
      }
    }

    uses.set(block.id, blockUses);
    definitions.set(block.id, blockDefinitions);
  }

  const result = solveBackwardMayAnalysis(
    graph,
    uses,
    definitions,
    phiEdgeUses,
  );
  return { liveIn: result.in, liveOut: result.out };
}

function expressionKey(expression: AvailableExpression): string {
  const operandKey = (operand: Operand): [string, string | number] =>
    operand.type === "Variable"
      ? ["Variable", operand.name]
      : ["Constant", operand.value];
  return JSON.stringify([
    expression.operator,
    operandKey(expression.left),
    operandKey(expression.right),
  ]);
}

function expressionUsesVariable(
  expression: AvailableExpression,
  variable: string,
): boolean {
  return (
    (expression.left.type === "Variable" &&
      expression.left.name === variable) ||
    (expression.right.type === "Variable" &&
      expression.right.name === variable)
  );
}

export function analyzeAvailableExpressions(
  graph: ControlFlowGraph,
): AvailableExpressionsAnalysis {
  const errors = validateCFG(graph);
  if (errors.length > 0) {
    throw new Error(`Cannot analyze invalid CFG: ${errors.join(" ")}`);
  }

  const expressions = new Map<string, AvailableExpression>();
  const reachable = new Set(graph.reachableBlockIds);

  for (const block of graph.blocks) {
    if (!reachable.has(block.id)) {
      continue;
    }
    for (const instruction of block.instructions) {
      if (instruction.type !== "Binary") {
        continue;
      }
      const expression = {
        operator: instruction.operator,
        left: instruction.left,
        right: instruction.right,
      };
      expressions.set(expressionKey(expression), expression);
    }
  }

  const universe = new Set(expressions.keys());
  const generated = new Map<string, Set<string>>();
  const killed = new Map<string, Set<string>>();

  for (const block of graph.blocks) {
    const blockGenerated = new Set<string>();
    const blockKilled = new Set<string>();

    for (const instruction of block.instructions) {
      if (instruction.type === "Binary") {
        const expression = {
          operator: instruction.operator,
          left: instruction.left,
          right: instruction.right,
        };
        blockGenerated.add(expressionKey(expression));
      }

      const variable = getDefinition(instruction);
      if (!variable) {
        continue;
      }

      for (const key of universe) {
        const expression = expressions.get(key);
        if (expression && expressionUsesVariable(expression, variable)) {
          blockGenerated.delete(key);
          blockKilled.add(key);
        }
      }
    }

    generated.set(block.id, blockGenerated);
    killed.set(block.id, blockKilled);
  }

  const result = solveForwardMustAnalysis(
    graph,
    universe,
    generated,
    killed,
  );
  return {
    availableIn: result.in,
    availableOut: result.out,
    expressions,
  };
}

function cloneSetMap<T>(
  values: Map<string, Set<T>>,
): Map<string, Set<T>> {
  return new Map(
    [...values].map(([blockId, set]) => [blockId, new Set(set)]),
  );
}

export class AnalysisManager {
  private instructions: Instruction[];
  private graph: ControlFlowGraph | undefined;
  private liveness: LivenessAnalysis | undefined;
  private availableExpressions: AvailableExpressionsAnalysis | undefined;
  private currentRevision = 0;

  constructor(instructions: readonly Instruction[]) {
    this.instructions = [...instructions];
  }

  get revision(): number {
    return this.currentRevision;
  }

  setInstructions(instructions: readonly Instruction[]): void {
    this.instructions = [...instructions];
    this.invalidate();
  }

  invalidate(): void {
    this.currentRevision++;
    this.graph = undefined;
    this.liveness = undefined;
    this.availableExpressions = undefined;
  }

  getLiveness(): LivenessAnalysis {
    this.liveness ??= analyzeLiveness(this.getGraph());
    return {
      liveIn: cloneSetMap(this.liveness.liveIn),
      liveOut: cloneSetMap(this.liveness.liveOut),
    };
  }

  getAvailableExpressions(): AvailableExpressionsAnalysis {
    this.availableExpressions ??= analyzeAvailableExpressions(
      this.getGraph(),
    );
    return {
      availableIn: cloneSetMap(this.availableExpressions.availableIn),
      availableOut: cloneSetMap(this.availableExpressions.availableOut),
      expressions: new Map(
        [...this.availableExpressions.expressions].map(
          ([key, expression]) => [
            key,
            {
              ...expression,
              left: { ...expression.left },
              right: { ...expression.right },
            },
          ],
        ),
      ),
    };
  }

  private getGraph(): ControlFlowGraph {
    this.graph ??= buildCFG(this.instructions);
    return this.graph;
  }
}
