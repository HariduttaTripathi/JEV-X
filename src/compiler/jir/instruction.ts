
export type Operand =
  | {
      type: "Constant";
      value: number;
    }
  | {
      type: "Variable";
      name: string;
    };

export type Instruction =
  | {
      type: "Binary";
      result: string;
      operator: "+" | "-" | "*" | "/";
      left: Operand;
      right: Operand;
    }
  | {
      type: "Assign";
      variable: string;
      value: Operand;
    }
  | {
      type: "Return";
      value: Operand;
    };

export interface JIRProgram {
  instructions: Instruction[];
}
