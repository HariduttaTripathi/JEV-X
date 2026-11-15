from __future__ import annotations

import json
from typing import Protocol, TypeVar
from urllib.error import HTTPError, URLError
from urllib.request import (
    HTTPRedirectHandler,
    Request,
    build_opener,
)

from pydantic import BaseModel, ValidationError

from .config import Settings
from .schemas import (
    BenchmarkResult,
    CandidateEvaluation,
    CandidatePatch,
    JIRProgram,
    OptimizationRequest,
    StrictModel,
    validation_error_summary,
)


class GatewayError(RuntimeError):
    """A compiler API request or response failed validation."""


class _NoRedirectHandler(HTTPRedirectHandler):
    def redirect_request(self, request, file, code, message, headers, new_url):
        return None


class CompilerGateway(Protocol):
    def evaluate_candidate(
        self,
        request: OptimizationRequest,
        patch: CandidatePatch,
    ) -> CandidateEvaluation: ...

    def benchmark_candidate(
        self,
        request_id: str,
        original: JIRProgram,
        candidate: JIRProgram,
    ) -> BenchmarkResult: ...


class EvaluationRequest(OptimizationRequest):
    patch: CandidatePatch


class BenchmarkRequest(StrictModel):
    request_id: str
    program: JIRProgram
    candidate_program: JIRProgram


ResponseModel = TypeVar("ResponseModel", bound=BaseModel)


class HttpCompilerGateway:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def evaluate_candidate(
        self,
        request: OptimizationRequest,
        patch: CandidatePatch,
    ) -> CandidateEvaluation:
        payload = EvaluationRequest(
            **request.model_dump(),
            patch=patch,
        )
        return self._post(
            "/api/ai/evaluate-candidate",
            payload.model_dump(mode="json"),
            CandidateEvaluation,
        )

    def benchmark_candidate(
        self,
        request_id: str,
        original: JIRProgram,
        candidate: JIRProgram,
    ) -> BenchmarkResult:
        payload = BenchmarkRequest(
            request_id=request_id,
            program=original,
            candidate_program=candidate,
        )
        return self._post(
            "/api/ai/benchmark-candidate",
            payload.model_dump(mode="json"),
            BenchmarkResult,
        )

    def _post(
        self,
        path: str,
        payload: dict[str, object],
        response_model: type[ResponseModel],
    ) -> ResponseModel:
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if self._settings.compiler_api_token:
            headers["Authorization"] = (
                "Bearer " + self._settings.compiler_api_token.get_secret_value()
            )
        request = Request(
            self._settings.compiler_api_url.rstrip("/") + path,
            data=json.dumps(payload, allow_nan=False).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        try:
            with build_opener(_NoRedirectHandler).open(
                request,
                timeout=self._settings.request_timeout_seconds,
            ) as response:
                body = response.read()
        except HTTPError as error:
            error.close()
            raise GatewayError(
                f"Compiler API returned HTTP {error.code}."
            ) from error
        except (URLError, TimeoutError) as error:
            raise GatewayError(f"Compiler API request failed: {error}") from error

        try:
            decoded = json.loads(body)
        except json.JSONDecodeError as error:
            raise GatewayError(
                "Compiler API returned invalid JSON."
            ) from error
        try:
            return response_model.model_validate(decoded)
        except ValidationError as error:
            raise GatewayError(
                "Compiler API response failed schema validation: "
                + validation_error_summary(error)
            ) from error
