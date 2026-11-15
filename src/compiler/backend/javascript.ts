import type { Comparison, Instruction, JIRProgram, Operand } from "../jir/instruction.js";
import { createBasicBlocks } from "../cfg/basicBlock.js";
import { buildCFG, validateCFG } from "../cfg/cfg.js";
import { MAX_EXECUTION_STEPS } from "../jir/interpreter.js";
import { verifyJIR } from "../optimizer/verifier.js";

function quote(value: string): string {
  return JSON.stringify(value);
}

function numberLiteral(value: number): string {
  return Object.is(value, -0) ? "-0" : String(value);
}

function renderOperand(operand: Operand): string {
  return operand.type === "Constant"
    ? numberLiteral(operand.value)
    : `__read(${quote(operand.name)})`;
}

function renderComparison(comparison: Comparison): string {
  return `${renderOperand(comparison.left)} ${comparison.operator} ${renderOperand(comparison.right)}`;
}

function getLabelPositions(instructions: Instruction[]): Map<string, number> {
  const labels = new Map<string, number>();
  for (let index = 0; index < instructions.length; index++) {
    const instruction = instructions[index];
    if (instruction?.type === "Label") {
      labels.set(instruction.name, index);
    }
  }
  return labels;
}

function getBlockIds(instructions: Instruction[]): string[] {
  const blockIds: string[] = [];
  for (const block of createBasicBlocks(instructions)) {
    for (const _instruction of block.instructions) {
      blockIds.push(block.id);
    }
  }
  return blockIds;
}

function generateInstructionCase(
  instruction: Instruction,
  index: number,
  labelPositions: Map<string, number>,
): string[] {
  const lines = [`    case ${index}: {`];

  if (instruction.type === "Label") {
    lines.push("      __pc++;", "      continue;");
  } else if (instruction.type === "Assign") {
    lines.push(
      `      __variables.set(${quote(instruction.variable)}, ${renderOperand(instruction.value)});`,
      "      __pc++;",
      "      continue;",
    );
  } else if (instruction.type === "Binary") {
    const left = renderOperand(instruction.left);
    const right = renderOperand(instruction.right);
    if (instruction.operator === "/") {
      lines.push(
        `      const __right = ${right};`,
        '      if (__right === 0) throw new Error("Division by zero");',
        `      const __value = ${left} / __right;`,
      );
    } else {
      lines.push(
        `      const __value = ${left} ${instruction.operator} ${right};`,
      );
    }
    lines.push(
      '      if (!Number.isFinite(__value)) throw new Error("Arithmetic operation produced a non-finite result");',
      `      __variables.set(${quote(instruction.result)}, __value);`,
      "      __pc++;",
      "      continue;",
    );
  } else if (instruction.type === "Return") {
    lines.push(
      `      return { returned: true, value: ${renderOperand(instruction.value)} };`,
    );
  } else if (instruction.type === "Jump") {
    const target = labelPositions.get(instruction.target);
    if (target === undefined) {
      throw new Error(`Cannot generate JavaScript: label "${instruction.target}" is undefined.`);
    }
    lines.push(
      "      __pendingTransfer = true;",
      `      __pc = ${target};`,
      "      continue;",
    );
  } else if (instruction.type === "Branch") {
    const trueTarget = labelPositions.get(instruction.trueTarget);
    const falseTarget = labelPositions.get(instruction.falseTarget);
    if (trueTarget === undefined || falseTarget === undefined) {
      throw new Error("Cannot generate JavaScript: branch target is undefined.");
    }
    lines.push(
      "      __pendingTransfer = true;",
      `      __pc = (${renderComparison(instruction.condition)}) ? ${trueTarget} : ${falseTarget};`,
      "      continue;",
    );
  } else {
    const predecessorCases = instruction.incoming.flatMap((incoming) => [
      `        case ${quote(incoming.blockId)}:`,
      `          __variables.set(${quote(instruction.result)}, ${renderOperand(incoming.value)});`,
      "          break;",
    ]);
    lines.push(
      "      switch (__predecessor) {",
      ...predecessorCases,
      "        default:",
      `          throw new Error(${quote(`Phi value "${instruction.result}" has no incoming value for predecessor "`)} + (__predecessor ?? "entry") + ${quote('".')});`,
      "      }",
      "      __pc++;",
      "      continue;",
    );
  }

  lines.push("    }");
  return lines;
}

export function generateJavaScript(program: JIRProgram): string {
  const verification = verifyJIR(program, {
    allowMultipleDefinitions: true,
  });
  if (!verification.valid) {
    throw new Error(
      `Cannot generate JavaScript from invalid JIR: ${verification.errors.join(" ")}`,
    );
  }

  const graph = buildCFG(program.instructions);
  const cfgErrors = validateCFG(graph);
  if (cfgErrors.length > 0) {
    throw new Error(
      `Cannot generate JavaScript from invalid CFG: ${cfgErrors.join(" ")}`,
    );
  }

  const labelPositions = getLabelPositions(program.instructions);
  const blockIds = getBlockIds(program.instructions);
  const lines = [
    "(() => {",
    "  const __variables = new Map();",
    `  const __blockByInstruction = ${JSON.stringify(blockIds)};`,
    "  let __pc = 0;",
    "  let __currentBlock = null;",
    "  let __predecessor = null;",
    "  let __pendingTransfer = false;",
    "  const __read = (name) => {",
    "    if (!__variables.has(name)) {",
    "      throw new Error(\"Variable '\" + name + \"' is not defined\");",
    "    }",
    "    return __variables.get(name);",
    "  };",
    `  for (let __steps = 0; __steps < ${MAX_EXECUTION_STEPS}; __steps++) {`,
    `    if (__pc >= ${program.instructions.length}) {`,
    "      return { returned: false, value: undefined };",
    "    }",
    "    const __executingBlock = __blockByInstruction[__pc] ?? null;",
    "    if (__pendingTransfer || __executingBlock !== __currentBlock) {",
    "      __predecessor = __currentBlock;",
    "      __currentBlock = __executingBlock;",
    "      __pendingTransfer = false;",
    "    }",
    "    switch (__pc) {",
    ...program.instructions.flatMap((instruction, index) =>
      generateInstructionCase(instruction, index, labelPositions),
    ),
    "      default:",
    "        return { returned: false, value: undefined };",
    "    }",
    "  }",
    `  throw new Error("Execution stopped after ${MAX_EXECUTION_STEPS} steps. Possible infinite loop.");`,
    "})()",
  ];

  return lines.join("\n");
}
