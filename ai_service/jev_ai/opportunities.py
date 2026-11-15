from __future__ import annotations

import math
from typing import cast

from .schemas import (
    AssignInstruction,
    BinaryInstruction,
    ConstantOperand,
    JIRInstruction,
    Opportunity,
    OptimizationRequest,
    VariableOperand,
)


def _instruction_uses_variable(
    instruction: JIRInstruction,
    variable: str,
) -> bool:
    if instruction.type in {"Assign", "Return"}:
        return (
            instruction.value.type == "Variable"
            and instruction.value.name == variable
        )
    if instruction.type == "Binary":
        return any(
            operand.type == "Variable" and operand.name == variable
            for operand in (instruction.left, instruction.right)
        )
    if instruction.type == "Branch":
        return any(
            operand.type == "Variable" and operand.name == variable
            for operand in (instruction.condition.left, instruction.condition.right)
        )
    if instruction.type == "Phi":
        return any(
            incoming.value.type == "Variable"
            and incoming.value.name == variable
            for incoming in instruction.incoming
        )
    return False


def _target_block_for_index(
    request: OptimizationRequest,
    index: int,
) -> str | None:
    if request.cfg is None:
        return None
    for block in request.cfg.blocks:
        if index in block.instruction_indices:
            return block.id
    return None


def _as_instruction(value: dict[str, object]) -> JIRInstruction:
    from pydantic import TypeAdapter

    return cast(
        JIRInstruction,
        TypeAdapter(JIRInstruction).validate_python(value, strict=True),
    )


def detect_opportunities(request: OptimizationRequest) -> list[Opportunity]:
    instructions = request.program.instructions
    opportunities: list[Opportunity] = []

    for index, instruction in enumerate(instructions):
        target_block = _target_block_for_index(request, index)
        if instruction.type == "Binary":
            if (
                instruction.left.type == "Constant"
                and instruction.right.type == "Constant"
            ):
                left = instruction.left.value
                right = instruction.right.value
                if instruction.operator == "/" and right == 0:
                    continue
                if instruction.operator == "+":
                    value = left + right
                elif instruction.operator == "-":
                    value = left - right
                elif instruction.operator == "*":
                    value = left * right
                else:
                    value = left / right
                if math.isfinite(value):
                    replacement = _as_instruction(
                        {
                            "type": "Assign",
                            "variable": instruction.result,
                            "value": {"type": "Constant", "value": value},
                        }
                    )
                    opportunities.append(
                        Opportunity(
                            transformation_name="constant_folding",
                            instruction_index=index,
                            target_block=target_block,
                            expected_instruction=instruction,
                            replacement_instruction=cast(AssignInstruction, replacement),
                            expected_effect="Replace a constant binary operation with its result.",
                        )
                    )
                    continue

            right_is_positive_zero = (
                instruction.right.type == "Constant"
                and instruction.right.value == 0
                and math.copysign(1.0, instruction.right.value) > 0
            )
            right_is_one = (
                instruction.right.type == "Constant"
                and instruction.right.value == 1
            )
            identity_is_valid = (
                (instruction.operator == "-" and right_is_positive_zero)
                or (
                    instruction.operator in {"*", "/"}
                    and right_is_one
                )
            )
            if identity_is_valid:
                replacement = _as_instruction(
                    {
                        "type": "Assign",
                        "variable": instruction.result,
                        "value": instruction.left.model_dump(mode="json"),
                    }
                )
                opportunities.append(
                    Opportunity(
                        transformation_name="arithmetic_identity",
                        instruction_index=index,
                        target_block=target_block,
                        expected_instruction=instruction,
                        replacement_instruction=replacement,
                        expected_effect="Replace an arithmetic identity with its left operand.",
                    )
                )

        elif instruction.type == "Assign" and not any(
            _instruction_uses_variable(candidate, instruction.variable)
            for candidate in instructions
        ):
            opportunities.append(
                Opportunity(
                    transformation_name="dead_assignment",
                    instruction_index=index,
                    target_block=target_block,
                    expected_instruction=instruction,
                    replacement_instruction=None,
                    expected_effect="Remove an assignment to a variable unused by the program.",
                )
            )

    priority = {
        "dead_assignment": 0,
        "constant_folding": 1,
        "arithmetic_identity": 2,
    }
    opportunities.sort(
        key=lambda item: (
            priority[item.transformation_name],
            item.instruction_index,
        )
    )
    return opportunities


def validate_request_context(request: OptimizationRequest) -> None:
    if request.cfg is None:
        return
    blocks = request.cfg.blocks
    block_ids = [block.id for block in blocks]
    block_id_set = set(block_ids)
    if len(block_ids) != len(block_id_set):
        raise ValueError("CFG context contains duplicate block IDs.")
    if (
        request.cfg.entry_block_id is not None
        and request.cfg.entry_block_id not in block_id_set
    ):
        raise ValueError("CFG entry block does not exist.")
    if any(block_id not in block_id_set for block_id in request.cfg.exit_block_ids):
        raise ValueError("CFG exit block does not exist.")
    if any(
        block_id not in block_id_set
        for block_id in (
            request.cfg.reachable_block_ids + request.cfg.unreachable_block_ids
        )
    ):
        raise ValueError("CFG reachability references an unknown block.")
    seen_indices: set[int] = set()
    instruction_count = len(request.program.instructions)
    for block in blocks:
        for index in block.instruction_indices:
            if index >= instruction_count:
                raise ValueError(
                    f"CFG block {block.id} references out-of-range instruction {index}."
                )
            if index in seen_indices:
                raise ValueError(
                    f"CFG instruction {index} is assigned to multiple blocks."
                )
            seen_indices.add(index)
    if seen_indices != set(range(instruction_count)):
        raise ValueError("CFG context must assign each instruction to exactly one block.")

