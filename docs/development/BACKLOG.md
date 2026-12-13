# DevForge AI — Prioritised Backlog

Ordered. Each item lists the acceptance signal. Items move to IMPLEMENTATION_STATUS when done.
Last reviewed: 2026-12-12 (v0.1.3).

## Now (finish & harden P0)

1. **Manual real-provider validation** of all 13 slice criteria with Anthropic, OpenAI and a local OpenAI-compatible server (Ollama); record results. — Signal: run log in `docs/development/IMPLEMENTATION_STATUS.md`.
2. **Trust-on-first-use for repo allowlists** (T12): the first time a project's `allowed_commands` is used, confirm interactively and record a hash; re-confirm when it changes. — Signal: security test.
3. **Output guard: unfenced code heuristic** at levels ≤3. — Signal: eval compliance metric improves.
4. **AI eval harness skeleton** (`tests/ai-evaluations`), policy-compliance suite. — Signal: nightly report.
5. **ESLint + Prettier** config and CI step.
6. **Web platform account basics**: email verification, password reset, account deletion and synced-data deletion from the UI. — Signal: e2e tests.
7. **Publish to npm** (`devforge-ai`) once the npm account works; switch the site and README to `npm install -g devforge-ai`. — Signal: release workflow publishes on tag.

## Next (P1)

8. Agent loop with read/search tools and patch proposals; checkpoints (`git stash`-free snapshot dir) and `devforge undo`.
9. Skill taxonomy (`skills.yaml`: language, framework, domain levels) + skill inference from files/questions.
10. `devforge assess <skill>`: independent tasks with deterministic validators (tests, `terraform validate`, lint).
11. Retention scheduler + end-of-session reassessment prompt (dismissible, snoozable).
12. Ink TUI: streaming markdown, syntax highlighting, diff view, approval dialogs, token usage.
13. OS keychain credential storage for the CLI (keytar alternative without native deps, or platform CLIs); Windows ACLs for `~/.devforge`.
14. Session retention settings + `devforge data export|purge`.
15. VS Code extension: exercise in a real VS Code window; inline completions; Marketplace publishing.

## Later (P2)

16. MCP server exposing context/explain/review/verify/competency tools under the policy engine.
17. GitHub App: PR review comments; CI mode (`devforge review --ci --format sarif`).
18. Incident & architect modes (ADR generation).
19. Organisations, policy distribution, aggregate privacy-preserving insights.
20. Debugging simulator in remote sandboxes.

## Done

- **CI on macOS + Windows** (path handling, `git`, `0600` semantics). macOS green since v0.1.0; Windows added 2026-12-12 together with Windows command execution (`.cmd` shims), `.exe`-aware risk classification, case-insensitive sensitive files and native path canonicalisation.
- **VS Code extension MVP**: explain selection, hint, review, mode status bar, verify, diff-preview-then-apply.
- **Web control plane + opt-in sync**: accounts, CLI device login, metadata-only sync, dashboard, web Settings for provider/model (v0.1.1), Cloudflare Tunnel.
- **Providers**: Anthropic, OpenAI, Azure AI Foundry, Groq, Gemini, OpenAI-compatible; `provider list|models|set`; model/provider mismatch checks (v0.1.3).
- **Install without cloning**: self-contained CLI tarball on GitHub Releases, release workflow on `v*` tags.

## Open decisions

- Pricing and tier limits (defer until P1 retention data).
- Skill taxonomy source: curated vs. derived from public frameworks (e.g. SFIA-like).
- Whether evidence sync uploads transcripts at all (current default: no; opt-in with `--include-transcripts`).
- JetBrains strategy: native plugin vs. LSP-style bridge to the Node core.
