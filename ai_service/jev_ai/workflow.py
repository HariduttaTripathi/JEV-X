from __future__ import annotations

from typing import TypedDict

from langgraph.graph import END, START, StateGraph
from pydantic import ValidationError

from .experiments import (
    ExperimentKnowledge,
    ExperimentRecord,
    ExperimentRecorder,
    new_record,
)
from .gateway import CompilerGateway, GatewayError
from .opportunities import detect_opportunities, validate_request_context
from .provider import CandidateProvider
from .schemas import (
    BenchmarkResult,
    CandidateEvaluation,
    CandidatePatch,
    Opportunity,
    OptimizationOutcome,
    OptimizationRequest,
    validation_error_summary,
)


class WorkflowState(TypedDict, total=False):
    request: OptimizationRequest
    opportunities: list[Opportunity]
    selected: Opportunity | None
    candidate_raw: object
    candidate: CandidatePatch | None
    validation_error: str
    provider_error: str
    gateway_error: str
    repair_feedback: str | None
    repair_attempts: int
    evaluation: CandidateEvaluation | None
    benchmark: BenchmarkResult | None
    accepted: bool
    verified: bool
    equivalent: bool
    beneficial: bool
    reason: str
    record: ExperimentRecord
    outcome: OptimizationOutcome


class OptimizationWorkflow:
    def __init__(
        self,
        *,
        provider: CandidateProvider,
        compiler: CompilerGateway,
        recorder: ExperimentRecorder,
        knowledge: ExperimentKnowledge | None = None,
        max_repairs: int = 1,
    ) -> None:
        if not 0 <= max_repairs <= 2:
            raise ValueError("max_repairs must be between 0 and 2.")
        self._provider = provider
        self._compiler = compiler
        self._recorder = recorder
        self._knowledge = knowledge
        self._max_repairs = max_repairs
        self._graph = self._build_graph()

    def run(self, request: OptimizationRequest) -> OptimizationOutcome:
        state = self._graph.invoke(
            {"request": request, "repair_attempts": 0},
            config={"recursion_limit": 32},
        )
        outcome = state.get("outcome")
        if outcome is None:
            raise RuntimeError("AI optimization workflow ended without an outcome.")
        return outcome

    def _build_graph(self):
        graph = StateGraph(WorkflowState)
        graph.add_node("analyze", self._analyze)
        graph.add_node("plan", self._plan)
        graph.add_node("select", self._select)
        graph.add_node("generate", self._generate)
        graph.add_node("validate", self._validate)
        graph.add_node("repair", self._repair)
        graph.add_node("evaluate", self._evaluate)
        graph.add_node("benchmark", self._benchmark)
        graph.add_node("decide", self._decide)
        graph.add_node("record", self._record)
        graph.add_node("finish", self._finish)

        graph.add_edge(START, "analyze")
        graph.add_edge("analyze", "plan")
        graph.add_edge("plan", "select")
        graph.add_conditional_edges(
            "select",
            self._route_after_select,
            {"generate": "generate", "record": "record"},
        )
        graph.add_edge("generate", "validate")
        graph.add_conditional_edges(
            "validate",
            self._route_after_validate,
            {
                "evaluate": "evaluate",
                "repair": "repair",
                "record": "record",
            },
        )
        graph.add_edge("repair", "generate")
        graph.add_conditional_edges(
            "evaluate",
            self._route_after_evaluate,
            {"benchmark": "benchmark", "record": "record"},
        )
        graph.add_edge("benchmark", "decide")
        graph.add_edge("decide", "record")
        graph.add_edge("record", "finish")
        graph.add_edge("finish", END)
        return graph.compile()

    def _analyze(self, state: WorkflowState) -> dict[str, object]:
        request = state["request"]
        validate_request_context(request)
        return {}

    def _plan(self, state: WorkflowState) -> dict[str, object]:
        opportunities = detect_opportunities(state["request"])
        if self._knowledge is None or not opportunities:
            return {"opportunities": opportunities}

        rankings = self._knowledge.ranked_transformations()
        ranking_by_name = {
            ranking.transformation_name: (index, ranking)
            for index, ranking in enumerate(rankings)
        }
        priority = {
            "dead_assignment": 0,
            "constant_folding": 1,
            "arithmetic_identity": 2,
        }
        opportunities.sort(
            key=lambda opportunity: (
                0
                if opportunity.transformation_name in ranking_by_name
                else 1,
                -ranking_by_name[opportunity.transformation_name][1].score
                if opportunity.transformation_name in ranking_by_name
                else 0,
                ranking_by_name[opportunity.transformation_name][0]
                if opportunity.transformation_name in ranking_by_name
                else priority[opportunity.transformation_name],
                opportunity.instruction_index,
            )
        )
        return {"opportunities": opportunities}

    def _select(self, state: WorkflowState) -> dict[str, object]:
        opportunities = state.get("opportunities", [])
        if not opportunities:
            return {
                "selected": None,
                "reason": "No supported optimization opportunity was found.",
                "accepted": False,
                "verified": False,
                "equivalent": False,
                "beneficial": False,
            }
        return {"selected": opportunities[0]}

    def _route_after_select(self, state: WorkflowState) -> str:
        return "generate" if state.get("selected") is not None else "record"

    def _generate(self, state: WorkflowState) -> dict[str, object]:
        selected = state.get("selected")
        if selected is None:
            return {"provider_error": "No optimization opportunity was selected."}
        try:
            raw_candidate = self._provider.generate(
                state["request"],
                selected,
                state.get("repair_feedback"),
            )
        except RuntimeError as error:
            return {"provider_error": str(error)}
        return {
            "candidate_raw": raw_candidate,
            "candidate": None,
            "validation_error": "",
            "provider_error": "",
        }

    def _validate(self, state: WorkflowState) -> dict[str, object]:
        if state.get("provider_error"):
            return {"candidate": None}
        try:
            candidate = CandidatePatch.model_validate(state.get("candidate_raw"))
        except ValidationError as error:
            return {
                "candidate": None,
                "validation_error": validation_error_summary(error),
            }

        selected = state.get("selected")
        if selected is None:
            return {
                "candidate": None,
                "validation_error": "No optimization opportunity was selected.",
            }
        if (
            candidate.transformation_name != selected.transformation_name
            or candidate.target_block != selected.target_block
            or len(candidate.changes) != 1
            or candidate.changes[0].instruction_index != selected.instruction_index
            or candidate.changes[0].expected_instruction
            != selected.expected_instruction
        ):
            return {
                "candidate": None,
                "validation_error": (
                    "Candidate does not match the selected opportunity and its "
                    "instruction precondition."
                ),
            }
        change = candidate.changes[0]
        if selected.replacement_instruction is None:
            if change.action != "remove_instruction":
                return {
                    "candidate": None,
                    "validation_error": "Selected opportunity requires removing an instruction.",
                }
        elif (
            change.action != "replace_instruction"
            or change.replacement_instruction != selected.replacement_instruction
        ):
            return {
                "candidate": None,
                "validation_error": (
                    "Candidate replacement does not match the selected safe rewrite."
                ),
            }
        return {"candidate": candidate, "validation_error": ""}

    def _route_after_validate(self, state: WorkflowState) -> str:
        if state.get("candidate") is not None:
            return "evaluate"
        if state.get("provider_error"):
            return "record"
        if state.get("repair_attempts", 0) < self._max_repairs:
            return "repair"
        reason = state.get("validation_error", "Candidate validation failed.")
        return "record"

    def _repair(self, state: WorkflowState) -> dict[str, object]:
        return {
            "repair_attempts": state.get("repair_attempts", 0) + 1,
            "repair_feedback": state.get(
                "validation_error",
                "Return a valid patch that exactly matches the selected opportunity.",
            ),
        }

    def _evaluate(self, state: WorkflowState) -> dict[str, object]:
        request = state["request"]
        candidate = state.get("candidate")
        if candidate is None:
            return {
                "gateway_error": "No validated candidate was available for evaluation.",
                "reason": "Candidate evaluation was not possible.",
                "accepted": False,
            }
        try:
            evaluation = self._compiler.evaluate_candidate(request, candidate)
        except GatewayError as error:
            return {
                "gateway_error": str(error),
                "reason": str(error),
                "accepted": False,
                "verified": False,
                "equivalent": False,
                "beneficial": False,
            }
        if not evaluation.applied:
            reason = evaluation.reason or "Compiler rejected the candidate patch."
        elif not evaluation.verified:
            reason = evaluation.reason or "Compiler verification failed."
        elif not evaluation.equivalent:
            reason = evaluation.reason or "Compiler equivalence check failed."
        else:
            reason = evaluation.reason
        return {
            "evaluation": evaluation,
            "verified": evaluation.verified,
            "equivalent": evaluation.equivalent,
            "beneficial": False,
            "reason": reason,
        }

    def _route_after_evaluate(self, state: WorkflowState) -> str:
        evaluation = state.get("evaluation")
        if (
            state.get("gateway_error")
            or evaluation is None
            or not evaluation.applied
            or not evaluation.verified
            or not evaluation.equivalent
            or evaluation.candidate_program is None
        ):
            return "record"
        return "benchmark"

    def _benchmark(self, state: WorkflowState) -> dict[str, object]:
        evaluation = state.get("evaluation")
        if evaluation is None or evaluation.candidate_program is None:
            return {
                "gateway_error": "Compiler evaluation did not return candidate JIR.",
                "reason": "Benchmarking was not possible.",
            }
        try:
            result = self._compiler.benchmark_candidate(
                state["request"].request_id,
                state["request"].program,
                evaluation.candidate_program,
            )
        except GatewayError as error:
            return {
                "gateway_error": str(error),
                "reason": str(error),
                "beneficial": False,
            }
        return {"benchmark": result, "beneficial": result.beneficial}

    def _decide(self, state: WorkflowState) -> dict[str, object]:
        benchmark = state.get("benchmark")
        beneficial = (
            benchmark is not None
            and benchmark.beneficial
            and benchmark.meets_acceptance_criteria is True
        )
        accepted = (
            state.get("verified", False)
            and state.get("equivalent", False)
            and beneficial
        )
        if accepted:
            reason = (
                "Candidate passed compiler verification, equivalence, "
                "and benchmark gates."
            )
        elif benchmark is not None and not benchmark.beneficial:
            reason = (
                "Candidate was verified and equivalent but did not improve "
                "measured runtime."
            )
        elif benchmark is not None and not benchmark.meets_acceptance_criteria:
            reason = (
                "Candidate was verified and equivalent but did not meet "
                "the benchmark quality policy"
                + (
                    ": " + benchmark.acceptance_reason
                    if benchmark.acceptance_reason
                    else "."
                )
            )
        else:
            reason = state.get("reason", "Candidate did not pass all acceptance gates.")
        return {
            "accepted": accepted,
            "beneficial": beneficial,
            "reason": reason,
        }

    def _record(self, state: WorkflowState) -> dict[str, object]:
        request = state["request"]
        candidate = state.get("candidate")
        evaluation = state.get("evaluation")
        benchmark = state.get("benchmark")
        if state.get("accepted", False):
            reason = "Candidate passed verification, equivalence, and benchmark gates."
        elif state.get("provider_error"):
            reason = "Candidate generation failed."
        elif state.get("validation_error"):
            reason = "Candidate failed patch schema or selected-opportunity validation."
        elif state.get("gateway_error"):
            reason = "Compiler evaluation or benchmarking request failed."
        elif evaluation is not None and not evaluation.applied:
            reason = "Compiler rejected the candidate patch."
        elif evaluation is not None and not evaluation.verified:
            reason = "Candidate failed compiler verification."
        elif evaluation is not None and not evaluation.equivalent:
            reason = "Candidate failed differential-equivalence checks."
        elif benchmark is not None and not benchmark.beneficial:
            reason = "Candidate did not improve measured runtime."
        elif (
            benchmark is not None
            and benchmark.meets_acceptance_criteria is not True
        ):
            reason = "Candidate did not meet the benchmark quality policy."
        elif state.get("selected") is None:
            reason = "No supported optimization opportunity was found."
        else:
            reason = "Candidate did not pass all acceptance gates."
        record = new_record(
            request_id=request.request_id,
            candidate_id=candidate.candidate_id if candidate else None,
            transformation_name=(
                candidate.transformation_name if candidate else None
            ),
            accepted=state.get("accepted", False),
            verified=state.get("verified", False),
            equivalent=state.get("equivalent", False),
            beneficial=state.get("beneficial", False),
            reason=reason,
            benchmark=benchmark,
        )
        self._recorder.record(record)
        return {"record": record, "reason": reason}

    def _finish(self, state: WorkflowState) -> dict[str, object]:
        candidate = state.get("candidate")
        benchmark = state.get("benchmark")
        record = state.get("record")
        if record is None:
            raise RuntimeError("AI optimization workflow did not record its result.")
        outcome = OptimizationOutcome(
            request_id=state["request"].request_id,
            candidate=candidate,
            accepted=state.get("accepted", False),
            verified=state.get("verified", False),
            equivalent=state.get("equivalent", False),
            beneficial=state.get("beneficial", False),
            reason=state.get("reason", "Candidate was not accepted."),
            benchmark=benchmark,
            experiment_id=record.experiment_id,
        )
        return {"outcome": outcome}
