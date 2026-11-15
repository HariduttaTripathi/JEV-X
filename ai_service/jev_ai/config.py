from __future__ import annotations

import os
from typing import Literal
from urllib.parse import urlparse

from pydantic import BaseModel, ConfigDict, Field, SecretStr, model_validator


class Settings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["mock", "groq"] = "mock"
    allow_remote_ir: bool = False
    model_name: str = "llama-3.3-70b-versatile"
    groq_api_key: SecretStr | None = None
    request_timeout_seconds: float = Field(default=20, gt=0, le=120)
    max_retries: int = Field(default=2, ge=0, le=5)
    max_repairs: int = Field(default=1, ge=0, le=2)
    compiler_api_url: str = "http://127.0.0.1:8000"
    compiler_api_token: SecretStr | None = None
    experiment_db: str = "ai_service/experiments.sqlite3"

    @model_validator(mode="after")
    def validate_provider_settings(self) -> Settings:
        if self.mode == "groq" and not self.groq_api_key:
            raise ValueError("JEV_AI_GROQ_API_KEY is required when mode is groq.")
        if self.mode == "groq" and not self.allow_remote_ir:
            raise ValueError(
                "Set JEV_AI_ALLOW_REMOTE_IR=true to explicitly allow sending JIR to Groq."
            )

        parsed = urlparse(self.compiler_api_url)
        if (
            parsed.scheme not in {"http", "https"}
            or not parsed.hostname
            or parsed.username is not None
            or parsed.password is not None
            or parsed.query
            or parsed.fragment
        ):
            raise ValueError("Compiler API URL must be an absolute HTTP(S) URL.")
        is_loopback = parsed.hostname in {"localhost", "127.0.0.1", "::1"}
        if parsed.scheme != "https" and not is_loopback:
            raise ValueError(
                "Non-loopback compiler APIs must use HTTPS."
            )
        if not is_loopback and not self.compiler_api_token:
            raise ValueError(
                "A bearer token is required for a non-loopback compiler API."
            )
        return self


def load_settings() -> Settings:
    values: dict[str, object] = {
        "mode": os.getenv("JEV_AI_MODE", "mock"),
        "allow_remote_ir": os.getenv(
            "JEV_AI_ALLOW_REMOTE_IR",
            "false",
        ).lower()
        in {"true", "1", "yes"},
        "model_name": os.getenv(
            "JEV_AI_MODEL_NAME",
            "llama-3.3-70b-versatile",
        ),
        "request_timeout_seconds": float(
            os.getenv("JEV_AI_TIMEOUT_SECONDS", "20")
        ),
        "max_retries": int(os.getenv("JEV_AI_MAX_RETRIES", "2")),
        "max_repairs": int(os.getenv("JEV_AI_MAX_REPAIRS", "1")),
        "compiler_api_url": os.getenv(
            "JEV_COMPILER_API_URL",
            "http://127.0.0.1:8000",
        ),
        "experiment_db": os.getenv(
            "JEV_AI_EXPERIMENT_DB",
            "ai_service/experiments.sqlite3",
        ),
    }

    api_key = os.getenv("JEV_AI_GROQ_API_KEY")
    if api_key:
        values["groq_api_key"] = SecretStr(api_key)
    compiler_token = os.getenv("JEV_COMPILER_API_TOKEN")
    if compiler_token:
        values["compiler_api_token"] = SecretStr(compiler_token)
    return Settings.model_validate(values)
