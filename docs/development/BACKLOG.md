# DevForge AI — Prioritised Backlog (post vertical slice)

Ordered. Each item lists the acceptance signal. Items move to IMPLEMENTATION_STATUS when done.

## Now (finish & harden P0)

1. **Manual real-provider validation** of all 13 slice criteria with Anthropic and Ollama; record results. — Signal: run log in `docs/development/IMPLEMENTATION_STATUS.md`.
2. **CI on macOS + Windows** (path handling, `git` availability, `0600` semantics). — Signal: green matrix.
3. **Trust-on-first-use for repo allowlists** (T12): first time a project's `allowed_commands` is used, confirm interactively and record hash. — Signal: security test.
4. **Output guard: unfenced code heuristic** at levels ≤3. — Signal: eval compliance metric improves.
5. **AI eval harness skeleton** (`tests/ai-evaluations`), policy-compliance suite. — Signal: nightly report.
6. **ESLint + Prettier** config and CI step.

## Next (P1)

7. Thin `sdk` facade + VS Code extension MVP (explain selection, hint, review, mode status bar).
8. Agent loop with read/search tools and patch proposals; checkpoints (`git stash`-free snapshot dir) and `devforge undo`.
9. Skill taxonomy (`skills.yaml`: language, framework, domain levels) + skill inference from files/questions.
10. `devforge assess <skill>`: independent tasks with deterministic validators (tests, `terraform validate`, lint).
11. Retention scheduler + end-of-session reassessment prompt (dismissible, snoozable).
12. Ink TUI: streaming markdown, syntax highlighting, diff view, approval dialogs, token usage.
13. OS keychain credential storage (keytar alternative without native deps, or platform CLIs).
14. Session retention settings + `devforge data export|purge`.

## Later (P2)

15. MCP server exposing context/explain/review/verify/competency tools under policy engine.
16. GitHub App: PR review comments; CI mode (`devforge review --ci --format sarif`).
17. Incident & architect modes (ADR generation).
18. Web control plane + opt-in sync (Phase 6).
19. Organisations, policy distribution, aggregate privacy-preserving insights.
20. Debugging simulator in remote sandboxes.

## Open decisions

- Pricing and tier limits (defer until P1 retention data).
- Skill taxonomy source: curated vs. derived from public frameworks (e.g. SFIA-like). 
- Whether evidence sync uploads transcripts at all (default: no).
- JetBrains strategy: native plugin vs. LSP-style bridge to the Node core.
