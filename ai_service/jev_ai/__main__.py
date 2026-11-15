from __future__ import annotations

import json
import sys

from pydantic import ValidationError

from .config import load_settings
from .experiments import SQLiteExperimentStore
from .gateway import HttpCompilerGateway
from .provider import DeterministicMockProvider, GroqCandidateProvider
from .schemas import OptimizationRequest, validation_error_summary
from .workflow import OptimizationWorkflow


def main() -> int:
    settings = load_settings()
    provider = (
        DeterministicMockProvider()
        if settings.mode == "mock"
        else GroqCandidateProvider(settings)
    )
    experiment_store = SQLiteExperimentStore(settings.experiment_db)
    workflow = OptimizationWorkflow(
        provider=provider,
        compiler=HttpCompilerGateway(settings),
        recorder=experiment_store,
        knowledge=experiment_store,
        max_repairs=settings.max_repairs,
    )

    for line_number, line in enumerate(sys.stdin, start=1):
        if not line.strip():
            continue
        try:
            request = OptimizationRequest.model_validate(json.loads(line))
        except json.JSONDecodeError as error:
            print(
                json.dumps(
                    {
                        "line": line_number,
                        "error": "Invalid JSON optimization request.",
                    }
                ),
                file=sys.stderr,
                flush=True,
            )
            return 2
        except ValidationError as error:
            print(
                json.dumps(
                    {
                        "line": line_number,
                        "error": "Invalid optimization request: "
                        + validation_error_summary(error),
                    }
                ),
                file=sys.stderr,
                flush=True,
            )
            return 2
        outcome = workflow.run(request)
        print(outcome.model_dump_json(), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
