# DevForge AI — Prioritised Backlog

Ordered. Each item lists the acceptance signal. Items move to IMPLEMENTATION_STATUS when done.
Last reviewed: 2026-12-13 (P1 and P2 built; unreleased).

## Now (finish & harden P0)

1. **Manual real-provider validation** of all 13 slice criteria with Anthropic, OpenAI and a local OpenAI-compatible server (Ollama); record results. — Signal: run log in `docs/development/IMPLEMENTATION_STATUS.md`.
2. **Trust-on-first-use for repo allowlists** (T12): the first time a project's `allowed_commands` is used, confirm interactively and record a hash; re-confirm when it changes. — Signal: security test.
3. **Output guard: unfenced code heuristic** at levels ≤3. — Signal: eval compliance metric improves.
4. **AI eval harness skeleton** (`tests/ai-evaluations`), policy-compliance suite. — Signal: nightly report.
5. **ESLint + Prettier** config and CI step.
6. **Web platform account basics**: email verification, password reset, account deletion and synced-data deletion from the UI. — Signal: e2e tests.
7. **Switch npm publishing to trusted publishing** (OIDC) and remove the `NPM_TOKEN` secret: configure the trusted publisher for `devforge-ai` on npmjs.com, then set `NPM_TRUSTED_PUBLISHING=true`.

## Next (follow-ups from P1/P2)

8. **VS Code in a real window**: run the extension (including inline completions) in VS Code itself; publish to the Marketplace (needs publisher `devforge` and `VSCE_PAT`).
9. **Real OS keychain backends**: exercise macOS Keychain, Linux Secret Service and Windows DPAPI on real machines (tests use fake runners).
10. **GitHub App** posting inline PR review comments (today: the DevForge Action uploads SARIF and keeps one summary comment).
11. **Remote sandboxes** for assessments and the debugging simulator (today: local temp directories, validators run with normal command policy).
12. **Full-screen TUI** (Ink or similar), if wanted: the CLI has streaming output with ANSI syntax and diff highlighting, without a new dependency.
13. **Organisations**: email invites, more than one organisation per user, audit log of policy changes, SSO.
14. **Profile switcher in VS Code and the dashboard** (today they follow `DEVFORGE_PROFILE` or the saved default).
15. **CI templates as packages**: a GitLab CI/CD component and an Azure DevOps task, and running the CI.md pipelines in a test matrix.
16. **Floating Action tag** (`v0` → latest 0.x) moved by `cut-release`, so users can follow minor releases.

## Done

- **Profiles, settings and CI integrations (unreleased)**: `devforge profile` (per-terminal profiles), `devforge config get|set|unset|keys`, web preferences applied by sync, `review --ci` JUnit / GitLab Code Quality / `--output`, the GitHub Action, and CI.md pipelines for Jenkins, GitLab, Azure Pipelines, Bitbucket and CircleCI.
- **Published to npm**: `devforge-ai@0.2.0` (2026-12-13, with provenance); site and README install with `npm install -g devforge-ai`.
- **P1/P2 (released in 0.2.0)**:
  - Agent loop: read/search tools, patch proposals, checkpoints, `devforge apply` and `devforge undo`.
  - Skills taxonomy (`skills.yaml`) and repo skill inference.
  - `devforge assess` and `devforge simulate` with deterministic validators.
  - Refresh scheduler and nudges (`devforge refresh`, snoozable).
  - ANSI syntax and diff highlighting in the terminal.
  - OS keychain credential storage; Windows ACLs on `~/.devforge`.
  - Session retention and `devforge data export|purge`.
  - VS Code inline completions (opt-in, level 5+) and a Marketplace publishing step.
  - MCP server (`devforge mcp`).
  - `devforge review --ci` (SARIF, JSON, Markdown, `--fail-on`).
  - `devforge adr`, `devforge incident` and `devforge postmortem`.
  - Organisations: invite codes, roles, a web-edited org policy synced strictest-wins, and k≥3 aggregate insights.
  - Release automation (`cut-release`).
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
