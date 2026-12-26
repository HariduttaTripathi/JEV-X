# JEV-X technical debt

## High priority

| Area | Technical impact | Recommended solution |
|---|---|---|
| Scope lowering names | Scoped source variables are mangled only during lowering, which may expose implementation names in diagnostics. | Add source-location-aware variable identities or an IR symbol table. |
| SSA unreachable pruning | Pruned regions are removed without a separate trace artifact. | Preserve unreachable-block removal metadata in compilation reports. |
| Experiment API synchronization | Node queries Python for SQLite data through a subprocess. | Consider one shared database service or library boundary for low-latency production use. |
| Differential scope | Equivalent execution evidence covers only one interpreter execution. | Add deterministic seeded workloads and variable/environment comparison. |
| SSA destruction coverage | Edge-split destruction is implemented, but production SSA destruction needs broader critical-edge and coalescing coverage. | Add nested-loop, irregular-CFG, and copy-coalescing tests. |
| JavaScript benchmark scope | Generated-code benchmarking is implemented for one workload shape. | Add workload suites and confidence/variance controls. |
| Source locations | Program-level source spans and parser diagnostics are implemented. | Extend statement and expression nodes with non-breaking source spans. |
| Dashboard authentication | The local dashboard calls loopback APIs without token setup. | Add dashboard login/token configuration for non-loopback deployments. |
| Live provider coverage | Groq and other remote providers remain untested against live services. | Exercise only with explicit credentials and remote-IR consent. |

## Medium priority

- Benchmark quality metadata is implemented, but deterministic optimization
  acceptance should separately consume the policy rather than only reporting it.
- The API serializes CFG objects; non-enumerable metadata may need explicit DTO
  fields for stable external schemas.
- The pass manager executes passes in fixed order and does not expose pass
  rejection reasons for every non-change.
- Verification rejects duplicate definitions unless explicitly allowed, while
  SSA by design requires unique definitions.

## Documentation debt

- README status and API usage need to match implemented routes.
- Architecture diagrams and local run instructions need to include Node and
  Python processes.
- Formal verification claims must remain limited to structural/differential
  evidence.
