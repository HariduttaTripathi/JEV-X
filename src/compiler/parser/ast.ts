
export interface Program {
  type: "Program";
  body: Statement[];
}

export type Statement =
  | VariableDeclaration
  | ReturnStatement;

export interface VariableDeclaration {
  type: "VariableDeclaration";
  name: string;
  initializer: Expression;
}

export interface ReturnStatement {
  type: "ReturnStatement";
  argument: Expression;
}

export type Expression =
  | IntegerLiteral
  | Identifier
  | BinaryExpression;

export interface IntegerLiteral {
  type: "IntegerLiteral";
  value: number;
}

export interface Identifier {
  type: "Identifier";
  name: string;
}

export interface BinaryExpression {
  type: "BinaryExpression";
  operator: "+" | "-" | "*" | "/";
  left: Expression;
  right: Expression;
}
