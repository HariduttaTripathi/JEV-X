from __future__ import annotations

import json

import pytest

from jev_ai.config import Settings
from jev_ai.experiments import (
    ExperimentRecord,
    JsonlExperimentRecorder,
    SQLiteExperimentStore,
    new_record,
)
from jev_ai.opportunities import detect_opportunities
from jev_ai.provider import DeterministicMockProvider, GroqCandidateProvider
from jev_ai.schemas import (
    BenchmarkResult,
    CandidateEvaluation,
    CandidatePatch,
    JIRProgram,
    OptimizationOutcome,
    OptimizationRequest,
)
from jev_ai.workflow import OptimizationWorkflow


def request_with_constant_expression() -> OptimizationRequest:
    return OptimizationRequest.model_validate(
        {
            "request_id": "test-request",
            "program": {
                "instructions": [
                    {
                        "type": "Binary",
                        "result": "%t1",
                        "operator": "+",
                        "left": {"type": "Constant", "value": 2},
                        "right": {"type": "Constant", "value": 3},
                    },
                    {
                        "type": "Return",
                        "value": {"type": "Variable", "name": "%t1"},
                    },
                ]
            },
        }
    )


class MemoryRecorder:
    def __init__(self) -> None:
        self.records: list[ExperimentRecord] = []

    def record(self, record: ExperimentRecord) -> str:
        self.records.append(record)
        return record.experiment_id


class PassingCompiler:
    def __init__(self, *, beneficial: bool = True) -> None:
        self.beneficial = beneficial
        self.evaluation_calls = 0
        self.benchmark_calls = 0

    def evaluate_candidate(
        self,
        request: OptimizationRequest,
        patch: CandidatePatch,
    ) -> CandidateEvaluation:
        self.evaluation_calls += 1
        instructions = list(request.program.instructions)
        change = patch.changes[0]
        if change.action == "remove_instruction":
            instructions.pop(change.instruction_index)
        else:
            instructions[change.instruction_index] = change.replacement_instruction
        return CandidateEvaluation(
            applied=True,
            verified=True,
            equivalent=True,
            candidate_program=JIRProgram(instructions=instructions),
            reason="Compiler verification and equivalence passed.",
        )

    def benchmark_candidate(
        self,
        request_id: str,
        original: JIRProgram,
        candidate: JIRProgram,
    ) -> BenchmarkResult:
        self.benchmark_calls += 1
        return BenchmarkResult(
            baseline_ms=10,
            candidate_ms=5 if self.beneficial else 10,
            beneficial=self.beneficial,
            methodology="Deterministic test measurement.",
            candidate_wins=7 if self.beneficial else 0,
            candidate_win_rate=1.0 if self.beneficial else 0.0,
            meets_acceptance_criteria=self.beneficial,
            acceptance_reason=(
                "Paired measurements meet the benchmark quality policy."
                if self.beneficial
                else "candidate wins are below 80%"
            ),
        )


class RepairingProvider:
    def __init__(self) -> None:
        self.calls = 0
        self.delegate = DeterministicMockProvider()

    def generate(self, request, opportunity, repair_feedback=None) -> object:
        self.calls += 1
        if self.calls == 1:
            return {"invalid": "candidate"}
        assert repair_feedback
        return self.delegate.generate(request, opportunity)


class SensitiveInvalidProvider:
    def generate(self, request, opportunity, repair_feedback=None) -> object:
        return {"unexpected": "DO_NOT_PERSIST_THIS_PATCH"}


def test_strict_request_schema_rejects_unknown_fields() -> None:
    request = request_with_constant_expression().model_dump(mode="json")
    request["unexpected"] = True

    try:
        OptimizationRequest.model_validate(request)
    except ValueError as error:
        assert "Extra inputs are not permitted" in str(error)
    else:
        raise AssertionError("Unexpected request fields must be rejected.")


def test_groq_requires_explicit_remote_ir_consent_and_credentials() -> None:
    with pytest.raises(ValueError, match="JEV_AI_GROQ_API_KEY"):
        Settings(mode="groq")
    with pytest.raises(ValueError, match="JEV_AI_ALLOW_REMOTE_IR"):
        Settings(mode="groq", groq_api_key="test-key")
    settings = Settings(
        mode="groq",
        allow_remote_ir=True,
        groq_api_key="test-key",
    )
    assert settings.mode == "groq"
    with pytest.raises(ValueError, match="explicit remote IR consent"):
        GroqCandidateProvider(Settings(groq_api_key="test-key"))


def test_patch_schema_requires_exactly_one_matched_change() -> None:
    request = request_with_constant_expression()
    opportunity = detect_opportunities(request)[0]
    patch_data = DeterministicMockProvider().generate(request, opportunity)
    assert isinstance(patch_data, dict)
    patch_data["changes"][0]["expected_instruction"]["left"]["value"] = 99

    try:
        CandidatePatch.model_validate(patch_data)
    except ValueError as error:
        assert "precondition" in str(error).lower()
    else:
        raise AssertionError("Mismatched preconditions must be rejected.")


def test_opportunity_detection_preserves_signed_zero_rules() -> None:
    negative_zero_request = OptimizationRequest.model_validate(
        {
            "request_id": "negative-zero",
            "program": {
                "instructions": [
                    {
                        "type": "Assign",
                        "variable": "unused",
                        "value": {"type": "Constant", "value": 1},
                    },
                    {
                        "type": "Binary",
                        "result": "%t1",
                        "operator": "-",
                        "left": {"type": "Variable", "name": "x"},
                        "right": {"type": "Constant", "value": -0.0},
                    },
                    {
                        "type": "Binary",
                        "result": "%t2",
                        "operator": "+",
                        "left": {"type": "Variable", "name": "x"},
                        "right": {"type": "Constant", "value": 0.0},
                    },
                    {
                        "type": "Return",
                        "value": {"type": "Constant", "value": 0.0},
                    },
                ]
            },
        }
    )

    opportunities = detect_opportunities(negative_zero_request)

    assert [(item.instruction_index, item.transformation_name) for item in opportunities] == [
        (0, "dead_assignment"),
    ]


def test_workflow_evaluates_benchmarks_and_records_accepted_result() -> None:
    request = request_with_constant_expression()
    compiler = PassingCompiler()
    recorder = MemoryRecorder()
    workflow = OptimizationWorkflow(
        provider=DeterministicMockProvider(),
        compiler=compiler,
        recorder=recorder,
    )

    outcome = workflow.run(request)

    assert isinstance(outcome, OptimizationOutcome)
    assert outcome.accepted is True
    assert outcome.verified is True
    assert outcome.equivalent is True
    assert outcome.beneficial is True
    assert outcome.candidate is not None
    assert outcome.candidate.transformation_name == "constant_folding"
    assert compiler.evaluation_calls == 1
    assert compiler.benchmark_calls == 1
    assert len(recorder.records) == 1
    assert recorder.records[0].accepted is True
    assert recorder.records[0].request_id == request.request_id


def test_workflow_rejects_unbeneficial_candidate() -> None:
    request = request_with_constant_expression()
    compiler = PassingCompiler(beneficial=False)
    recorder = MemoryRecorder()
    workflow = OptimizationWorkflow(
        provider=DeterministicMockProvider(),
        compiler=compiler,
        recorder=recorder,
    )

    outcome = workflow.run(request)

    assert outcome.accepted is False
    assert outcome.verified is True
    assert outcome.equivalent is True
    assert outcome.beneficial is False
    assert "did not improve measured runtime" in outcome.reason
    assert recorder.records[0].accepted is False


def test_workflow_rejects_statistically_unreliable_benchmark() -> None:
    request = request_with_constant_expression()
    recorder = MemoryRecorder()

    class UnreliablePassingCompiler(PassingCompiler):
        def benchmark_candidate(
            self,
            request_id,
            original,
            candidate,
        ) -> BenchmarkResult:
            self.benchmark_calls += 1
            return BenchmarkResult(
                baseline_ms=10,
                candidate_ms=9,
                beneficial=True,
                methodology="Test measurement with insufficient evidence.",
                candidate_wins=4,
                candidate_win_rate=4 / 7,
                meets_acceptance_criteria=False,
                acceptance_reason="candidate wins are below 80%",
            )

    compiler = UnreliablePassingCompiler()
    workflow = OptimizationWorkflow(
        provider=DeterministicMockProvider(),
        compiler=compiler,
        recorder=recorder,
    )

    outcome = workflow.run(request)

    assert outcome.accepted is False
    assert outcome.verified is True
    assert outcome.equivalent is True
    assert outcome.beneficial is False
    assert "benchmark quality policy" in outcome.reason
    assert recorder.records[0].accepted is False


def test_workflow_repairs_invalid_patch_once_before_evaluation() -> None:
    request = request_with_constant_expression()
    provider = RepairingProvider()
    compiler = PassingCompiler()
    workflow = OptimizationWorkflow(
        provider=provider,
        compiler=compiler,
        recorder=MemoryRecorder(),
        max_repairs=1,
    )

    outcome = workflow.run(request)

    assert outcome.accepted is True
    assert provider.calls == 2
    assert compiler.evaluation_calls == 1


def test_workflow_records_no_opportunity() -> None:
    request = OptimizationRequest.model_validate(
        {
            "request_id": "no-op",
            "program": {
                "instructions": [
                    {
                        "type": "Return",
                        "value": {"type": "Constant", "value": 4},
                    }
                ]
            },
        }
    )
    compiler = PassingCompiler()
    recorder = MemoryRecorder()
    workflow = OptimizationWorkflow(
        provider=DeterministicMockProvider(),
        compiler=compiler,
        recorder=recorder,
    )

    outcome = workflow.run(request)

    assert outcome.accepted is False
    assert "No supported optimization opportunity" in outcome.reason
    assert compiler.evaluation_calls == 0
    assert len(recorder.records) == 1


def test_jsonl_recorder_persists_structured_experiment(tmp_path) -> None:
    request = request_with_constant_expression()
    compiler = PassingCompiler()
    recorder = JsonlExperimentRecorder(tmp_path / "experiments.jsonl")
    workflow = OptimizationWorkflow(
        provider=DeterministicMockProvider(),
        compiler=compiler,
        recorder=recorder,
    )

    outcome = workflow.run(request)
    record = json.loads((tmp_path / "experiments.jsonl").read_text(encoding="utf-8"))

    assert record["experiment_id"] == outcome.experiment_id
    assert record["request_id"] == request.request_id
    assert "program" not in record
    assert "candidate_id" in record


def test_sqlite_store_persists_history_and_ranks_transformations(tmp_path) -> None:
    database_path = tmp_path / "experiments.sqlite3"
    store = SQLiteExperimentStore(database_path)
    for index in range(5):
        store.record(
            new_record(
                request_id=f"constant-{index}",
                candidate_id=f"candidate-{index}",
                transformation_name="constant_folding",
                accepted=True,
                verified=True,
                equivalent=True,
                beneficial=True,
                reason="accepted",
                benchmark=BenchmarkResult(
                    baseline_ms=10,
                    candidate_ms=5,
                    beneficial=True,
                    methodology="test",
                ),
            )
        )
    for index in range(5):
        store.record(
            new_record(
                request_id=f"dead-{index}",
                candidate_id=f"dead-candidate-{index}",
                transformation_name="dead_assignment",
                accepted=False,
                verified=True,
                equivalent=True,
                beneficial=False,
                reason="not beneficial",
                benchmark=BenchmarkResult(
                    baseline_ms=10,
                    candidate_ms=10,
                    beneficial=False,
                    methodology="test",
                ),
            )
        )

    reopened_store = SQLiteExperimentStore(database_path)
    rankings = reopened_store.ranked_transformations()
    recent = reopened_store.recent(limit=6)

    assert rankings[0].transformation_name == "constant_folding"
    assert rankings[0].attempts == 5
    assert rankings[0].accepted == 5
    assert rankings[0].score > rankings[1].score
    assert len(recent) == 6
    assert all(record.benchmark is not None for record in recent)


def test_workflow_uses_experiment_knowledge_to_prioritize_candidates(tmp_path) -> None:
    request = OptimizationRequest.model_validate(
        {
            "request_id": "knowledge-ranked",
            "program": {
                "instructions": [
                    {
                        "type": "Binary",
                        "result": "%t1",
                        "operator": "+",
                        "left": {"type": "Constant", "value": 2},
                        "right": {"type": "Constant", "value": 3},
                    },
                    {
                        "type": "Assign",
                        "variable": "unused",
                        "value": {"type": "Constant", "value": 1},
                    },
                    {
                        "type": "Return",
                        "value": {"type": "Variable", "name": "%t1"},
                    },
                ]
            },
        }
    )
    store = SQLiteExperimentStore(tmp_path / "knowledge.sqlite3")
    for index in range(5):
        store.record(
            new_record(
                request_id=f"constant-{index}",
                candidate_id=f"candidate-{index}",
                transformation_name="constant_folding",
                accepted=True,
                verified=True,
                equivalent=True,
                beneficial=True,
                reason="accepted",
                benchmark=None,
            )
        )
    store.record(
        new_record(
            request_id="dead-failure",
            candidate_id="dead-candidate",
            transformation_name="dead_assignment",
            accepted=False,
            verified=True,
            equivalent=True,
            beneficial=False,
            reason="not beneficial",
            benchmark=None,
        )
    )
    workflow = OptimizationWorkflow(
        provider=DeterministicMockProvider(),
        compiler=PassingCompiler(),
        recorder=store,
        knowledge=store,
    )

    outcome = workflow.run(request)

    assert outcome.candidate is not None
    assert outcome.candidate.transformation_name == "constant_folding"
    assert outcome.accepted is True


def test_invalid_candidate_content_is_not_written_to_experiment_log(tmp_path) -> None:
    request = request_with_constant_expression()
    compiler = PassingCompiler()
    log_path = tmp_path / "experiments.jsonl"
    workflow = OptimizationWorkflow(
        provider=SensitiveInvalidProvider(),
        compiler=compiler,
        recorder=JsonlExperimentRecorder(log_path),
        max_repairs=0,
    )

    outcome = workflow.run(request)

    log_content = log_path.read_text(encoding="utf-8")
    assert outcome.accepted is False
    assert "DO_NOT_PERSIST_THIS_PATCH" not in log_content
    assert "DO_NOT_PERSIST_THIS_PATCH" not in outcome.reason
