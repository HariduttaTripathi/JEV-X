
export interface Program {
  type: "Program";
  body: Statement[];
  sourceSpan?: SourceSpan;
}

export interface SourceSpan {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

export type Statement =
  | VariableDeclaration
  | AssignmentStatement
  | BlockStatement
  | IfStatement
  | WhileStatement
  | ReturnStatement;

export interface VariableDeclaration {
  type: "VariableDeclaration";
  name: string;
  initializer: Expression;
  sourceSpan?: SourceSpan;
}

export interface ReturnStatement {
  type: "ReturnStatement";
  argument: Expression;
  sourceSpan?: SourceSpan;
}

export interface AssignmentStatement {
  type: "AssignmentStatement";
  name: string;
  value: Expression;
  sourceSpan?: SourceSpan;
}

export interface BlockStatement {
  type: "BlockStatement";
  body: Statement[];
  sourceSpan?: SourceSpan;
}

export interface IfStatement {
  type: "IfStatement";
  condition: ComparisonExpression;
  thenBody: BlockStatement;
  elseBody?: BlockStatement | IfStatement;
  sourceSpan?: SourceSpan;
}

export interface WhileStatement {
  type: "WhileStatement";
  condition: ComparisonExpression;
  body: BlockStatement;
  sourceSpan?: SourceSpan;
}

export type Expression =
  | IntegerLiteral
  | Identifier
  | ComparisonExpression
  | BinaryExpression;

export interface IntegerLiteral {
  type: "IntegerLiteral";
  value: number;
  sourceSpan?: SourceSpan;
}

export interface Identifier {
  type: "Identifier";
  name: string;
  sourceSpan?: SourceSpan;
}

export interface BinaryExpression {
  type: "BinaryExpression";
  operator: "+" | "-" | "*" | "/";
  left: Expression;
  right: Expression;
  sourceSpan?: SourceSpan;
}

export type ComparisonOperator =
  | "=="
  | "!="
  | "<"
  | ">"
  | "<="
  | ">=";

export interface ComparisonExpression {
  type: "ComparisonExpression";
  operator: ComparisonOperator;
  left: Expression;
  right: Expression;
  sourceSpan?: SourceSpan;
}
