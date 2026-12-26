# JEV-X deep correctness audit

## Audit date and scope

This audit covers the JevLang frontend, JIR lowering, CFG and SSA analysis,
optimization passes, trusted candidate patching, AI workflow, benchmark gate,
and public Node API. It is an implementation audit, not a formal-equivalence
proof.

## Evidence from the current implementation

- Lexing, parsing, semantic analysis, lowering, CFG, SSA, optimization, and
  JIR interpreter tests are implemented and passing.
- The full Vitest suite passed 223 tests across 24 files.
- The Python workflow suite passed 13 tests.
- `npm run typecheck` passed.

## Genuinely working

### Frontend

- Integer arithmetic, declarations, mutable assignments, lexical blocks,
  `return`, comparisons, `if`/`else`, and `while` parse and lower.
- `let` declarations are block scoped in source semantics. Nested declarations
  receive distinct lowering names, preventing source-name collisions.
- Nested loops and conditionals lower to labels, branches, jumps, and backedges.
- Integer literals outside the safe JavaScript integer range are rejected by
  the parser.

### CFG and SSA

- CFG blocks and edges cover fallthrough, return, jump, branch, and loop edges.
- Reachability, predecessors, successors, dominators, dominance frontiers,
  liveness, use-def, and reaching-definition metadata are implemented.
- SSA construction prunes unreachable regions before renaming and inserts phi
  nodes at dominance frontiers.
- SSA validation checks unique values, predecessor phi operands, and dominance
  of uses.
- Mutable JIR verification now additionally runs definite-assignment analysis
  across CFG predecessors and rejects uses not defined on every reachable path.

### Verification and optimization

- Candidate patch application verifies original and candidate JIR.
- Structural verification, CFG/SSA validation, differential execution, and
  instruction-count policy are separate gates.
- Constant folding is limited to finite, non-division-by-zero JavaScript
  results.
- Constant propagation is conservative across labels and terminators.
- CSE invalidates expressions for assignments and branches.
- Dead-code elimination preserves binary instructions that can fail or produce
  non-finite values.
- CFG simplification defers phi-containing programs.
- Loop invariant motion is limited to constant assignments in a unique
  preheader loop.
- Strength reduction is restricted to multiplication by two.

### AI boundary

- Opportunity detection and candidate selection are deterministic.
- The provider only proposes a strict, allowlisted patch.
- Candidate patches must exactly match the selected opportunity and one indexed
  rewrite.
- The TypeScript compiler gateway remains the authority for structural and
  differential acceptance.
- The mock provider provides deterministic offline operation.
- Groq is opt-in and requires credentials plus explicit remote-IR consent.
- Rejected patch content is not persisted.
- Every completed workflow decision is recorded as experiment metadata.

## Critical issues found and fixed

1. **Mutable-JIR path-uninitialized use**

   Mutable JIR verification previously used linear instruction order and could
   miss a variable that was defined on only one incoming CFG path.

   Fix: mutable JIR verification now uses the CFG definite-assignment analysis
   and rejects uses not definitely assigned on every reachable predecessor.

2. **AI benchmark policy was not enforced**

   The benchmark result exposed the 5%/7-sample/80% policy, but the AI workflow
   could accept solely from `candidate_ms < baseline_ms`.

   Fix: AI acceptance now requires `meets_acceptance_criteria == true`.

3. **Source integer range was unchecked**

   Integers above the exact safe range could enter JIR as rounded JavaScript
   numbers.

   Fix: parser rejects integers outside `Number.isSafeInteger`.

## Partial implementation

- SSA destruction is not implemented. JEV-X consumes phi-based SSA for analysis
  and verification but does not have a separate SSA-to-mutable-JIR lowering pass.
- Randomized differential coverage exists but is not broad source/CFG fuzzing.
- The benchmark suite is a JIR-interpreter workload only.
- Runtime timing is noisy and not a formal performance proof.
- `while` and `if` are supported without `for`, `break`, `continue`, functions,
  arrays, booleans, or source booleans.
- The deterministic pipeline has a benchmark report but does not yet consume
  paired benchmark quality metadata as an acceptance gate.
- No formal equivalence proof is claimed.
- SSA destruction is implemented with edge-split copies, but coalescing and
  irregular-CFG coverage remain broader research work.

## Missing or unsupported

- `else if` is accepted through parser fallback but can use only the established
  block grammar and lacks dedicated AST coverage tests at deeper nesting.
- Separate SSA destruction and mutable-JIR lowering.
- Native or JavaScript workload benchmarking.
- Seeded source fuzzing for lexer/parser/semantic/lowering/SSA passes.
- Stable source locations and variable identity metadata in diagnostics.
- Formal proof tooling.

## SSA audit notes

`buildSSA` rejects programs already containing phi nodes. This is appropriate
for construction but means callers must not run SSA construction twice.
Unreachable blocks are pruned by instruction-set reconstruction, then CFG and
SSA validation run again.

Phi placement uses dominance frontiers and pruned liveness. Incoming values are
written while dominator-tree renaming traverses each predecessor. Validation
requires exactly one incoming predecessor, no duplicates, and a dominating
definition.

Potential uninitialized mutable variables are rejected by definite-assignment
analysis where `allowMultipleDefinitions` is enabled.

## Benchmark audit

The comparison:

- Warms up both programs.
- Alternates baseline/candidate measurement order.
- Executes repeated batches.
- Reports median and mean, dispersion, range, throughput, and instruction count.
- Counts candidate wins pair by pair.
- Requires at least 7 samples, at least 5% median improvement, and 80% wins.

This is stronger than a raw faster-result check, but it remains a local
JIT-interpreter measurement. The AI workflow requires the quality result, while
deterministic optimization correctness remains primarily structural and
differential.

## Recommended next milestone

1. Add dedicated SSA destruction and round-trip phi tests.
2. Integrate benchmark-quality metadata into the deterministic optimization
   decision report and acceptance model.
3. Add seeded source-level fuzzing and nested control-flow equivalence tests.
4. Build a maintainable JavaScript workload benchmark suite.
5. Add an end-to-end Node/Python AI integration test using the mock provider.
