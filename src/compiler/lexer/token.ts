export type TokenType =
  | "LET"
  | "RETURN"
  | "WHILE"
  | "IF"
  | "ELSE"
  | "IDENTIFIER"
  | "INTEGER"
  | "EQUALS"
  | "EQUAL_EQUAL"
  | "BANG_EQUAL"
  | "LESS"
  | "LESS_EQUAL"
  | "GREATER"
  | "GREATER_EQUAL"
  | "PLUS"
  | "MINUS"
  | "STAR"
  | "SLASH"
  | "SEMICOLON"
  | "EOF"
  | "LPAREN"
  | "RPAREN"
  | "LBRACE"
  | "RBRACE";

export interface Token {
  type: TokenType;
  value: string;
  line: number;
  column: number;
}
