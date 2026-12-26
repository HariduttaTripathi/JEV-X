from __future__ import annotations

from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictInt,
    StrictStr,
    ValidationError,
    model_validator,
)


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


def validation_error_summary(error: ValidationError) -> str:
    return "; ".join(
        f"{'.'.join(str(part) for part in item['loc'])}: {item['msg']}"
        for item in error.errors(include_input=False)
    )


FiniteNumber = Annotated[float, Field(allow_inf_nan=False)]
VariableName = Annotated[StrictStr, Field(min_length=1, max_length=256)]
LabelName = Annotated[StrictStr, Field(min_length=1, max_length=256)]
BlockId = Annotated[StrictStr, Field(min_length=1, max_length=64)]
InstructionIndex = Annotated[StrictInt, Field(ge=0)]


class ConstantOperand(StrictModel):
    type: Literal["Constant"]
    value: FiniteNumber


class VariableOperand(StrictModel):
    type: Literal["Variable"]
    name: VariableName


Operand = Annotated[
    ConstantOperand | VariableOperand,
    Field(discriminator="type"),
]


class Comparison(StrictModel):
    operator: Literal["==", "!=", "<", ">", "<=", ">="]
    left: Operand
    right: Operand


class PhiIncoming(StrictModel):
    blockId: BlockId
    value: Operand


class BinaryInstruction(StrictModel):
    type: Literal["Binary"]
    result: VariableName
    operator: Literal["+", "-", "*", "/"]
    left: Operand
    right: Operand


class AssignInstruction(StrictModel):
    type: Literal["Assign"]
    variable: VariableName
    value: Operand


class ReturnInstruction(StrictModel):
    type: Literal["Return"]
    value: Operand


class LabelInstruction(StrictModel):
    type: Literal["Label"]
    name: LabelName


class JumpInstruction(StrictModel):
    type: Literal["Jump"]
    target: LabelName


class BranchInstruction(StrictModel):
    type: Literal["Branch"]
    condition: Comparison
    trueTarget: LabelName
    falseTarget: LabelName


class PhiInstruction(StrictModel):
    type: Literal["Phi"]
    result: VariableName
    incoming: list[PhiIncoming]


JIRInstruction = Annotated[
    BinaryInstruction
    | AssignInstruction
    | ReturnInstruction
    | LabelInstruction
    | JumpInstruction
    | BranchInstruction
    | PhiInstruction,
    Field(discriminator="type"),
]


class JIRProgram(StrictModel):
    instructions: list[JIRInstruction] = Field(max_length=100_000)


class CFGBlock(StrictModel):
    id: BlockId
    instruction_indices: list[InstructionIndex]
    predecessors: list[BlockId]
    successors: list[BlockId]


class CFGContext(StrictModel):
    entry_block_id: BlockId | None
    exit_block_ids: list[BlockId]
    blocks: list[CFGBlock] = Field(max_length=100_000)
    reachable_block_ids: list[BlockId]
    unreachable_block_ids: list[BlockId]


class AnalysisContext(StrictModel):
    live_in: dict[BlockId, list[VariableName]] = Field(default_factory=dict)
    live_out: dict[BlockId, list[VariableName]] = Field(default_factory=dict)
    reaching_definitions_in: dict[BlockId, list[InstructionIndex]] = Field(
        default_factory=dict
    )
    reaching_definitions_out: dict[BlockId, list[InstructionIndex]] = Field(
        default_factory=dict
    )
    available_expressions_in: dict[BlockId, list[StrictStr]] = Field(
        default_factory=dict
    )


class OptimizationRequest(StrictModel):
    request_id: Annotated[StrictStr, Field(min_length=1, max_length=128)]
    program: JIRProgram
    cfg: CFGContext | None = None
    ssa: JIRProgram | None = None
    analyses: AnalysisContext | None = None


TransformationName = Literal[
    "constant_folding",
    "arithmetic_identity",
    "dead_assignment",
]


class InstructionPrecondition(StrictModel):
    kind: Literal["instruction_matches"]
    instruction_index: InstructionIndex
    expected_instruction: JIRInstruction


class ReplaceInstruction(StrictModel):
    action: Literal["replace_instruction"]
    instruction_index: InstructionIndex
    expected_instruction: JIRInstruction
    replacement_instruction: JIRInstruction


class RemoveInstruction(StrictModel):
    action: Literal["remove_instruction"]
    instruction_index: InstructionIndex
    expected_instruction: JIRInstruction


PatchChange = Annotated[
    ReplaceInstruction | RemoveInstruction,
    Field(discriminator="action"),
]


class CandidatePatch(StrictModel):
    schema_version: Literal["1.0"]
    candidate_id: Annotated[
        StrictStr,
        Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$"),
    ]
    target_block: BlockId | None
    transformation_name: TransformationName
    preconditions: Annotated[
        list[InstructionPrecondition],
        Field(min_length=1, max_length=16),
    ]
    changes: Annotated[list[PatchChange], Field(min_length=1, max_length=16)]
    expected_effect: Annotated[StrictStr, Field(min_length=1, max_length=1000)]
    explanation: Annotated[StrictStr, Field(min_length=1, max_length=4000)]
    confidence: Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]

    @model_validator(mode="after")
    def validate_preconditions(self) -> CandidatePatch:
        preconditions = {
            item.instruction_index: item.expected_instruction
            for item in self.preconditions
        }
        if len(preconditions) != len(self.preconditions):
            raise ValueError("A patch may declare each precondition only once.")
        change_indexes = [change.instruction_index for change in self.changes]
        if len(change_indexes) != len(set(change_indexes)):
            raise ValueError("A patch may change each instruction only once.")
        if set(change_indexes) != set(preconditions):
            raise ValueError(
                "Each patch change must have exactly one matching precondition."
            )
        for change in self.changes:
            if preconditions[change.instruction_index] != change.expected_instruction:
                raise ValueError(
                    "Patch precondition does not match the expected instruction."
                )
        if len(self.changes) != 1:
            raise ValueError("The initial patch policy allows one change per candidate.")
        return self


class Opportunity(StrictModel):
    transformation_name: TransformationName
    instruction_index: InstructionIndex
    target_block: BlockId | None
    expected_instruction: JIRInstruction
    replacement_instruction: JIRInstruction | None
    expected_effect: Annotated[StrictStr, Field(min_length=1, max_length=1000)]


class CandidateEvaluation(StrictModel):
    applied: bool
    verified: bool
    equivalent: bool
    candidate_program: JIRProgram | None = None
    reason: StrictStr
    errors: list[StrictStr] = Field(default_factory=list)


class BenchmarkResult(StrictModel):
    baseline_ms: FiniteNumber
    candidate_ms: FiniteNumber
    beneficial: bool
    methodology: StrictStr
    candidate_wins: StrictInt | None = None
    candidate_win_rate: FiniteNumber | None = None
    meets_acceptance_criteria: bool | None = None
    acceptance_reason: StrictStr | None = None
    coefficient_of_variation: FiniteNumber | None = None
    outlier_count: StrictInt | None = None

    @model_validator(mode="after")
    def validate_measurements(self) -> BenchmarkResult:
        if self.baseline_ms < 0 or self.candidate_ms < 0:
            raise ValueError("Benchmark durations cannot be negative.")
        if self.beneficial != (self.candidate_ms < self.baseline_ms):
            raise ValueError(
                "beneficial must match the measured baseline and candidate durations."
            )
        return self


class OptimizationOutcome(StrictModel):
    request_id: StrictStr
    candidate: CandidatePatch | None
    accepted: bool
    verified: bool
    equivalent: bool
    beneficial: bool
    reason: StrictStr
    benchmark: BenchmarkResult | None = None
    experiment_id: StrictStr
