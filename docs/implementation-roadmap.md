# JEV-X implementation roadmap

## Stage A — Audit and baseline

- [Complete] Record repository structure, dependencies, validation commands, and
  baseline test results.
- [Complete] Create architecture, debt, and implementation status reports.

## Stage B — Repair integration failures

- [In progress] Correct API candidate response shape assertions.
- [In progress] Implement `compile`, `optimize`, and `health` API routes.
- [Pending] Add API tests for compile/optimize and strict source validation.
- [Pending] Expose experiment list/detail routes from one shared store.

## Stage C — Frontend and CFG correctness

- [Complete] Assignment syntax and AST/semantic support.
- [Complete] Block-scoped declarations and mutable reassignment.
- [Complete] `if`/`else` lowering to labels and branches.
- [Complete] `while` lowering with loop headers and backedges.
- [Complete] Unreachable-code removal before SSA construction.
- [Complete] Control-flow, scope, and loop interpreter regression tests.
- [Complete] Safe-integer source literals and CFG definite-assignment rejection.
- [Complete] Dedicated SSA destruction and branch/loop round-trip regression suite.

## Stage D — Optimizer correctness

- [Partial] Preserve pass ordering, cycle detection, structural verification,
  and transformation traces.
- [Pending] Prove each unsafe-looking rule's edge semantics.
- [Pending] Strengthen signed-zero, `NaN`, and `Infinity` handling.
- [In progress] Add explicit benefit thresholds based on instruction count and
  statistically meaningful measurement. JIR comparisons now expose 5% median,
  7-sample, and 80% paired-win criteria.
- [Complete] AI and deterministic workflow consume benchmark quality metadata.
- [Complete] Generated-JavaScript benchmark mode and API route.
- [Complete] Named JIR workload suite.
- [Complete] Source diagnostic formatting and API diagnostics.
- [Complete] CI workflow for Node and Python validation.
- [Complete] Irregular critical-edge SSA destruction coverage and copy coalescing helper.
- [Complete] Program source spans and source diagnostic formatting.
- [Complete] Benchmark coefficient-of-variation and outlier reporting.
- [Complete] Live Node/Python mock experiment-store integration test.
- [Complete] Groq remains opt-in and live services are not exercised.
- [Complete] SSA destruction coalescing option.
- [Complete] Hidden AST source spans.
- [Complete] Benchmark confidence metadata and resilient gates.
- [Complete] Real-data local dashboard.
- [Complete] Dashboard optional bearer-token support.
- [Complete] Nested-loop SSA destruction differential tests.
- [Complete] Source fuzz, division-by-zero, and non-finite runtime-error tests.
- [Complete] Live mock Node/Python AI gateway smoke test.

## Stage E — AI safety

- [Complete] Strict patch schema and allowlisted transformations.
- [Complete] Mock/offline provider and opt-in Groq mode.
- [Partial] Timeout/retry/repair handling and compiler gateway verification.
- [Pending] End-to-end Python-to-Node integration test.
- [Pending] Secrets and source-code persistence audit.

## Stage F — Knowledge and dashboard

- [Partial] SQLite experiment persistence and transformation rankings.
- [Pending] Node experiment endpoints backed by the SQLite store.
- [Pending] Lightweight dashboard connected to live endpoints.

## Stage G — Security and testing

- [Partial] Request size limits, bearer auth, JSON parsing, Zod validation,
  and redirect rejection.
- [Pending] Broader malformed JSON/resource exhaustion tests.
- [Pending] Seeded lexer/parser/JIR/SSA fuzz/property tests.
- [Pending] CI workflow.
