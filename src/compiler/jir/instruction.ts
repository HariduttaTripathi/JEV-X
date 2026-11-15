export type Operand =
  | {
      type: "Constant";
      value: number;
    }
  | {
      type: "Variable";
      name: string;
    };

export type ComparisonOperator =
  | "=="
  | "!="
  | "<"
  | ">"
  | "<="
  | ">=";

export interface Comparison {
  operator: ComparisonOperator;
  left: Operand;
  right: Operand;
}

export interface PhiIncoming {
  blockId: string;
  value: Operand;
}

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
    }
  | {
      type: "Label";
      name: string;
    }
  | {
      type: "Jump";
      target: string;
    }
  | {
      type: "Branch";
      condition: Comparison;
      trueTarget: string;
      falseTarget: string;
    }
  | {
      type: "Phi";
      result: string;
      incoming: PhiIncoming[];
    };

export interface JIRProgram {
  instructions: Instruction[];
}
