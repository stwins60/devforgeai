# DEVFORGE.md — conventions for this repository

- TypeScript strict, ESM, Node ≥ 18.18. No new runtime dependency without an ADR-level reason.
- Business logic belongs in `packages/core`; `apps/cli` only parses flags and renders `EngineEvent`s.
- Security decisions (permissions, redaction, sensitive files, policy) are enforced in code and tested in `packages/core/test`. Never rely on prompt text alone.
- Every behaviour change needs a test; never claim tests pass without running `npm test`.
- Exit codes and `--json` shapes are a public contract (docs/architecture/CLI_SPEC.md); change them deliberately.
