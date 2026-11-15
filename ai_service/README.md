# JEV-X AI optimization service

The Python service proposes only one allowlisted JIR rewrite at a time. Every
candidate must pass the TypeScript compiler's structural verification and
differential-equivalence gate before it is benchmarked. AI output is treated as
untrusted JSON; it is never evaluated as code or used to execute commands.

## Setup and run

From the repository root, install the package and test dependencies:

```powershell
python -m pip install -e ".[dev]"
python -m pytest
```

The command-line entry point reads one JSON optimization request per line and
prints one JSON outcome per request:

```powershell
$env:JEV_AI_MODE = "mock"
$env:JEV_COMPILER_API_URL = "http://127.0.0.1:8000"
Get-Content request.json | python -m jev_ai
```

The configured compiler API must implement the two endpoints below. Their
Node.js API integration is a later roadmap phase; until then the Python
workflow can be tested using its injected fake compiler gateway.

## Provider and privacy settings

The default provider is deterministic and offline (`JEV_AI_MODE=mock`). To use
Groq, configure all of the following explicitly:

- `JEV_AI_MODE=groq`
- `JEV_AI_GROQ_API_KEY`
- `JEV_AI_ALLOW_REMOTE_IR=true`

Groq mode sends the selected JIR and optional CFG/SSA/analysis context to the
configured Groq model. It is rejected by default unless remote IR processing
is explicitly enabled. Credentials are read from the environment, never
included in prompts or experiment records.

Additional settings:

- `JEV_AI_MODEL_NAME` (default `llama-3.3-70b-versatile`)
- `JEV_AI_TIMEOUT_SECONDS` (default `20`)
- `JEV_AI_MAX_RETRIES` (default `2`)
- `JEV_AI_MAX_REPAIRS` (default `1`, bounded to `0..2`)
- `JEV_COMPILER_API_URL` (default `http://127.0.0.1:8000`)
- `JEV_COMPILER_API_TOKEN` (required for non-loopback compiler APIs)
- `JEV_AI_EXPERIMENT_DB` (default `ai_service/experiments.sqlite3`)

Non-loopback compiler APIs must use HTTPS and a bearer token. The SQLite experiment store records decision metadata and timings, and ranks
transformations using a Wilson lower confidence bound over prior acceptance
results. It does not store input programs, patch bodies, prompts, or
credentials.

## Compiler API contract

`POST /api/ai/evaluate-candidate` receives an `OptimizationRequest` with an
additional `patch` field. The request shape is strict; unknown fields are
rejected. The response is:

```json
{
  "applied": true,
  "verified": true,
  "equivalent": true,
  "candidate_program": {"instructions": []},
  "reason": "Compiler verification and equivalence passed.",
  "errors": []
}
```

`candidate_program` may be `null` when the patch is rejected. The compiler must
set the verification and equivalence flags from its trusted patch application
and acceptance pipeline; the AI service does not infer either result from the
model's claims.

`POST /api/ai/benchmark-candidate` receives:

```json
{
  "request_id": "request-123",
  "program": {"instructions": []},
  "candidate_program": {"instructions": []}
}
```

and returns finite, nonnegative `baseline_ms` and `candidate_ms` values, a
`methodology` string, and `beneficial`. The Python service validates that
`beneficial` exactly matches `candidate_ms < baseline_ms`. This initial gate
uses the compiler's measurement; it is not a statistically rigorous benchmark
suite.

## Patch contract and workflow

The Python `CandidatePatch` schema mirrors
[`src/compiler/ai/patch.ts`](../src/compiler/ai/patch.ts): schema version
`1.0`, a valid candidate ID, selected transformation and block, explicit
instruction preconditions, one indexed change, effect/explanation text, and a
finite confidence in `[0, 1]`. The workflow additionally verifies the
candidate matches the selected opportunity before calling the compiler.

Supported transformations are constant folding (excluding division by zero),
safe arithmetic identities (excluding addition by zero because of signed-zero
semantics), and removal of an unused `Assign`. Failed schema validation may be
repaired within the configured limit; compiler rejection, equivalence failure,
or a non-beneficial measurement prevents acceptance. Every completed workflow
decision is written to the configured experiment recorder.
