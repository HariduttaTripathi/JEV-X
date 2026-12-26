from __future__ import annotations

import json
import math
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator, Protocol
from uuid import uuid4

from pydantic import Field

from .schemas import (
    BenchmarkResult,
    StrictModel,
    TransformationName,
)


class ExperimentRecord(StrictModel):
    experiment_id: str = Field(min_length=1, max_length=64)
    timestamp: str = Field(min_length=1, max_length=64)
    request_id: str = Field(min_length=1, max_length=128)
    candidate_id: str | None = None
    transformation_name: TransformationName | None = None
    accepted: bool
    verified: bool
    equivalent: bool
    beneficial: bool
    reason: str = Field(max_length=4000)
    benchmark: BenchmarkResult | None = None


class ExperimentRecorder(Protocol):
    def record(self, record: ExperimentRecord) -> str: ...


class ExperimentKnowledge(Protocol):
    def ranked_transformations(self) -> list[TransformationRanking]: ...


class TransformationRanking(StrictModel):
    transformation_name: TransformationName
    attempts: int = Field(ge=1)
    accepted: int = Field(ge=0)
    beneficial: int = Field(ge=0)
    acceptance_rate: float = Field(ge=0, le=1)
    beneficial_rate: float = Field(ge=0, le=1)
    score: float = Field(ge=0, le=1)


class JsonlExperimentRecorder:
    def __init__(self, path: str | Path) -> None:
        self._path = Path(path)

    def record(self, record: ExperimentRecord) -> str:
        line = json.dumps(record.model_dump(mode="json"), allow_nan=False)
        self._path.parent.mkdir(parents=True, exist_ok=True)
        with _write_lock:
            with self._path.open("a", encoding="utf-8") as output:
                output.write(line + "\n")
        return record.experiment_id


class SQLiteExperimentStore:
    def __init__(self, path: str | Path) -> None:
        self._path = Path(path)
        self._path.parent.mkdir(parents=True, exist_ok=True)
        self._initialize()

    @contextmanager
    def _connection(self) -> Iterator[sqlite3.Connection]:
        connection = sqlite3.connect(self._path, timeout=5.0)
        connection.row_factory = sqlite3.Row
        try:
            connection.execute("PRAGMA busy_timeout = 5000")
            yield connection
            connection.commit()
        except BaseException:
            connection.rollback()
            raise
        finally:
            connection.close()

    def _initialize(self) -> None:
        with self._connection() as connection:
            connection.execute("PRAGMA journal_mode = WAL")
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS experiments (
                    experiment_id TEXT PRIMARY KEY,
                    timestamp TEXT NOT NULL,
                    request_id TEXT NOT NULL,
                    candidate_id TEXT,
                    transformation_name TEXT,
                    accepted INTEGER NOT NULL CHECK (accepted IN (0, 1)),
                    verified INTEGER NOT NULL CHECK (verified IN (0, 1)),
                    equivalent INTEGER NOT NULL CHECK (equivalent IN (0, 1)),
                    beneficial INTEGER NOT NULL CHECK (beneficial IN (0, 1)),
                    reason TEXT NOT NULL,
                    baseline_ms REAL,
                    candidate_ms REAL,
                    benchmark_methodology TEXT
                )
                """
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS experiments_timestamp "
                "ON experiments(timestamp DESC)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS experiments_transformation "
                "ON experiments(transformation_name, accepted)"
            )

    def record(self, record: ExperimentRecord) -> str:
        benchmark = record.benchmark
        with self._connection() as connection:
            connection.execute(
                """
                INSERT INTO experiments (
                    experiment_id, timestamp, request_id, candidate_id,
                    transformation_name, accepted, verified, equivalent,
                    beneficial, reason, baseline_ms, candidate_ms,
                    benchmark_methodology
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    record.experiment_id,
                    record.timestamp,
                    record.request_id,
                    record.candidate_id,
                    record.transformation_name,
                    int(record.accepted),
                    int(record.verified),
                    int(record.equivalent),
                    int(record.beneficial),
                    record.reason,
                    benchmark.baseline_ms if benchmark else None,
                    benchmark.candidate_ms if benchmark else None,
                    benchmark.methodology if benchmark else None,
                ),
            )
        return record.experiment_id

    def recent(self, limit: int = 50) -> list[ExperimentRecord]:
        if not 1 <= limit <= 1000:
            raise ValueError("Experiment query limit must be between 1 and 1000.")
        with self._connection() as connection:
            rows = connection.execute(
                """
                SELECT experiment_id, timestamp, request_id, candidate_id,
                       transformation_name, accepted, verified, equivalent,
                       beneficial, reason, baseline_ms, candidate_ms,
                       benchmark_methodology
                FROM experiments
                ORDER BY timestamp DESC, experiment_id DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        return [self._record_from_row(row) for row in rows]

    def get(self, experiment_id: str) -> ExperimentRecord | None:
        if not 1 <= len(experiment_id) <= 64:
            raise ValueError("Experiment ID must contain 1 to 64 characters.")
        with self._connection() as connection:
            row = connection.execute(
                """
                SELECT experiment_id, timestamp, request_id, candidate_id,
                       transformation_name, accepted, verified, equivalent,
                       beneficial, reason, baseline_ms, candidate_ms,
                       benchmark_methodology
                FROM experiments
                WHERE experiment_id = ?
                """,
                (experiment_id,),
            ).fetchone()
        return self._record_from_row(row) if row is not None else None

    def ranked_transformations(self) -> list[TransformationRanking]:
        with self._connection() as connection:
            rows = connection.execute(
                """
                SELECT transformation_name,
                       COUNT(*) AS attempts,
                       SUM(accepted) AS accepted,
                       SUM(beneficial) AS beneficial
                FROM experiments
                WHERE transformation_name IS NOT NULL
                GROUP BY transformation_name
                """
            ).fetchall()

        rankings: list[TransformationRanking] = []
        for row in rows:
            attempts = int(row["attempts"])
            accepted = int(row["accepted"])
            beneficial = int(row["beneficial"])
            rankings.append(
                TransformationRanking(
                    transformation_name=row["transformation_name"],
                    attempts=attempts,
                    accepted=accepted,
                    beneficial=beneficial,
                    acceptance_rate=accepted / attempts,
                    beneficial_rate=beneficial / attempts,
                    score=_wilson_lower_bound(accepted, attempts),
                )
            )
        return sorted(
            rankings,
            key=lambda ranking: (
                -ranking.score,
                -ranking.acceptance_rate,
                -ranking.attempts,
                ranking.transformation_name,
            ),
        )

    @staticmethod
    def _record_from_row(row: sqlite3.Row) -> ExperimentRecord:
        benchmark = None
        if row["baseline_ms"] is not None and row["candidate_ms"] is not None:
            baseline_ms = float(row["baseline_ms"])
            candidate_ms = float(row["candidate_ms"])
            benchmark = BenchmarkResult(
                baseline_ms=baseline_ms,
                candidate_ms=candidate_ms,
                beneficial=candidate_ms < baseline_ms,
                methodology=row["benchmark_methodology"] or "",
            )
        return ExperimentRecord(
            experiment_id=row["experiment_id"],
            timestamp=row["timestamp"],
            request_id=row["request_id"],
            candidate_id=row["candidate_id"],
            transformation_name=row["transformation_name"],
            accepted=bool(row["accepted"]),
            verified=bool(row["verified"]),
            equivalent=bool(row["equivalent"]),
            beneficial=bool(row["beneficial"]),
            reason=row["reason"],
            benchmark=benchmark,
        )


_write_lock = threading.Lock()


def _wilson_lower_bound(successes: int, attempts: int) -> float:
    if attempts <= 0:
        return 0.0
    z = 1.96
    proportion = successes / attempts
    denominator = 1 + (z * z) / attempts
    center = proportion + (z * z) / (2 * attempts)
    margin = z * math.sqrt(
        proportion * (1 - proportion) / attempts
        + (z * z) / (4 * attempts * attempts)
    )
    return max(0.0, (center - margin) / denominator)


def new_record(
    *,
    request_id: str,
    candidate_id: str | None,
    transformation_name: TransformationName | None,
    accepted: bool,
    verified: bool,
    equivalent: bool,
    beneficial: bool,
    reason: str,
    benchmark: BenchmarkResult | None,
) -> ExperimentRecord:
    return ExperimentRecord(
        experiment_id=str(uuid4()),
        timestamp=datetime.now(timezone.utc).isoformat(),
        request_id=request_id,
        candidate_id=candidate_id,
        transformation_name=transformation_name,
        accepted=accepted,
        verified=verified,
        equivalent=equivalent,
        beneficial=beneficial,
        reason=reason,
        benchmark=benchmark,
    )
