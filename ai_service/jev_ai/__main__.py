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
    if "--experiments" in sys.argv:
        experiment_store = SQLiteExperimentStore(settings.experiment_db)
        limit = 50
        if len(sys.argv) >= 3:
            try:
                limit = int(sys.argv[2])
            except ValueError:
                print(
                    json.dumps({"error": "Invalid experiment limit."}),
                    file=sys.stderr,
                )
                return 2
        print(
            json.dumps(
                [
                    record.model_dump(mode="json")
                    for record in experiment_store.recent(limit)
                ],
                allow_nan=False,
            ),
            flush=True,
        )
        return 0
    if "--experiment" in sys.argv:
        experiment_store = SQLiteExperimentStore(settings.experiment_db)
        if len(sys.argv) < 3:
            print(
                json.dumps({"error": "Experiment ID is required."}),
                file=sys.stderr,
            )
            return 2
        record = experiment_store.get(sys.argv[2])
        print(
            json.dumps(
                record.model_dump(mode="json") if record else None,
                allow_nan=False,
            ),
            flush=True,
        )
        return 0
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
