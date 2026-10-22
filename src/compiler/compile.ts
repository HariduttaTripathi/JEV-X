
import { tokenize } from "./lexer/lexer.js";
import { parse } from "./parser/parser.js";
import { analyze } from "./semantic/analyzer.js";
import type { Program } from "./parser/ast.js";

export function compile(source: string): Program {
  // Stage 1: Convert source code into tokens.
  const tokens = tokenize(source);

  // Stage 2: Convert tokens into an Abstract Syntax Tree.
  const program = parse(tokens);

  // Stage 3: Check semantic correctness.
  analyze(program);

  // Return the AST if all stages succeed.
  return program;
}
