# JEV-X architecture audit

## Audit scope and baseline

The baseline was recorded before implementation changes:

- `npm run typecheck`: passed.
- `npm test`: 203 passed, 1 failed. The failure was an outdated API response
  shape assertion: the trusted gateway correctly preserved the `Return`
  instruction in the candidate JIR.
- `python -m pytest`: 12 passed.
- Vitest discovered 24 test files.

## Status classification

### Fully implemented

- JevLang integer expressions, `let`, `return`, lexing, parsing, semantic
  declaration checks, JIR lowering, and JIR interpretation.
- CFG construction, predecessors/successors, reachability, dominators,
  dominance frontiers, use-def information, liveness, and SSA validation.
- Deterministic passes for constants, algebraic identities, copies,
  common subexpressions, CFG simplification, dead code, loop invariants, and
  strength reduction, with a bounded pass manager.
- Structural JIR/SSA verification and differential execution checks.
- JavaScript JIR backend for the currently supported straight-line JIR subset.
- Strict AI patch schemas and the trusted TypeScript patch application gate.
- Python LangGraph-style workflow, mock provider, opt-in Groq provider,
  candidate repair limit, and SQLite experiment store.
- Repeated JIR benchmark measurements with median, mean, dispersion, and
  alternating paired samples.

### Partially implemented

- JevLang now supports mutable assignments, lexical blocks, `if`/`else`, and
  `while`; nested scopes are lowered to distinct JIR variable names.
- SSA construction prunes unreachable blocks before phi placement.
- CFG and SSA support control-flow lowering, but advanced loop optimization
  and complete phi use analysis across every optimization pass remain limited.
- Differential equivalence executes only the current interpreter entry path,
  without parameterized seeded workloads or complete environment comparison.
- Benchmarking measures the JIR interpreter, not compiled JavaScript or native
  machine code. Runtime benefit is not a hard acceptance requirement.
- Experiment querying exists in Python, but the Node API does not yet expose
  persistent experiment records or rankings.
- The API is in-process and supports compile/optimize and trusted candidate
  routes, but it has no standalone dashboard or persistent Node service state.

### Broken or failing

- No reproducible baseline failure remained in TypeScript after the response
  shape assertion is corrected.
- Remote providers are not live-validated as a test suite; Groq is
  intentionally opt-in and tested only through mock/provider boundaries.

### Not implemented

- Functions/scoped variables, assignments, loops, and conditional statements.
- Complete frontend fuzzing/property testing and formal semantic verification.
- Native or JavaScript execution benchmarking as a separate benchmark workload.
- Public experiment GET endpoints backed by a shared persistent store.
- Local dashboard.
- CI workflow and deployment configuration (excluded from scope).

## Key architectural risks

1. **Frontend/IR parity gap:** lexer tokens and AST definitions do not cover the
   intended control-flow language end to end.
2. **SSA destruction:** construction and validation are implemented, but a
   separate SSA-to-mutable-JIR destruction pass is not yet implemented.
3. **Dynamic equivalence limits:** one execution is evidence, not formal
   equivalence; unbounded or seeded input coverage must remain explicit.
4. **AI trust boundary:** the boundary is strong where implemented, but remote
   IR consent and credentials must stay outside prompts and records.
5. **Benchmark interpretation:** instruction-count reduction and noisy timings
   are not enough for a universal speedup claim.
6. **Mutable-JIR verification:** repeated definitions are allowed explicitly,
   with definite-assignment analysis added to catch CFG paths with missing definitions.
7. **SSA destruction:** edge-split copy lowering is implemented and round-trip
   tested for branch merges and loop backedges.
8. **JavaScript benchmarking:** generated code is benchmarked separately from
   JIR interpreter execution, with code-size and paired-win metadata.

## Recommended priority

1. Maintain unreachable-code pruning and SSA invariant tests.
2. Add dedicated SSA destruction and source-fuzz coverage.
3. Integrate benchmark-quality metadata into deterministic acceptance.
4. Build JavaScript/workload benchmark modes.
5. Add end-to-end Node/Python AI integration tests.
