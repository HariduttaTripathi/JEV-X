
export type TokenType =
  | "LET"
  | "RETURN"
  | "IDENTIFIER"
  | "INTEGER"
  | "EQUALS"
  | "PLUS"
  | "MINUS"
  | "STAR"
  | "SLASH"
  | "SEMICOLON"
  | "EOF";

export interface Token {
  type: TokenType;
  value: string;
  line: number;
  column: number;
}
