# DevForge AI — MVP Definition

The MVP is **CLI-first, editor-native, local-first**. Its job is to prove the differentiator: *assistance that adapts to the goal, and evidence that the developer understands the work*.

## Prioritisation

### P0 — Vertical slice (Phase 1–3)

| Area | Scope |
|---|---|
| Shared core | Config (global/project/org-policy, zod-validated), provider abstraction (anthropic, openai-compatible, mock), assistance policy engine + output guard, context engine, secret detection/redaction, tool permission engine, local JSON store, prompt builder |
| CLI | `init`, `mode`, `ask`, `chat`, `hint`, `explain`, `review`, `test`, `verify`, `skills`, `history`, `session`, `context`, `config`, `provider`, `doctor`, `version`; `--json`, `--non-interactive`, deterministic exit codes |
| Knowledge verification | Contextual questions from the session, rubric key points, model + deterministic grading, evidence record |
| Competency (minimal) | Evidence aggregation into proficiency + confidence, "insufficient evidence" |

### P1 — MVP completion

- VS Code extension (sidebar, explain selection, hint, review, diagnostics, mode switch, diff preview) via a thin SDK over `@devforge/core`.
- Agent loop with tool calling: read/search files, propose patches, checkpoints, apply on approval.
- Skill taxonomy, `assess` and `challenge` (independent mode, deterministic validation where possible).
- Retention scheduling (spaced reassessment).
- Ink-based TUI (diffs, approval prompts, token usage).
- OS keychain credential storage; `login`/`logout` once a cloud exists.
- Web control plane v0: auth, dashboard, privacy settings, opt-in sync.

### P2 — Ecosystem

MCP server/client, GitHub/GitLab integration, CI mode, JetBrains/Neovim, debugging simulators, architect/incident/interview/custom modes, organisations, SSO, billing.

## Vertical-slice acceptance criteria

A developer can, on a clean machine with Node ≥18.18:

| # | Criterion | Verified by |
|---|---|---|
| 1 | Install or run the CLI locally (`npm install && npm run build`, `node apps/cli/dist/index.js` or `npm link`) | Manual + CLI smoke test |
| 2 | Initialise an existing Git repository (`devforge init`) without overwriting existing files | Integration test |
| 3 | Configure an approved AI provider (`devforge provider set anthropic --model …`; key via env var) | Unit + manual |
| 4 | Select Learning, Guided or Production mode (`devforge mode learning`) | Unit + integration |
| 5 | Ask a technical question (`devforge ask "…"`) | Integration (mock provider) |
| 6 | Retrieve relevant repository context, excluding sensitive files (`devforge context "…"` shows it) | Unit + integration |
| 7 | Receive a streaming response | Integration (mock streams chunks); manual with real provider |
| 8 | Request progressively greater assistance (`devforge hint`, `--assistance N`) within policy ceilings | Unit (policy) + integration |
| 9 | Explain a selected source file (`devforge explain path`) with path confinement | Integration |
| 10 | Review an existing code change (`devforge review [--staged|--branch b]`) | Integration on temp git repo |
| 11 | Execute an approved validation command (`devforge test`) — denied by default when non-interactive and not allowlisted | Unit + integration |
| 12 | Complete a contextual knowledge verification exercise (`devforge verify`) | Integration (mock, scripted stdin) |
| 13 | Store session and competency evidence locally; view with `history`, `session show`, `skills` | Integration |

## Explicitly deferred (do not build before the slice is validated)

- Browser-based IDE, gamification, leaderboards (never), billing, enterprise SSO/SCIM.
- Microservices, Kubernetes, Redis, pgvector, S3 — no backend exists yet.
- Turborepo and the 25-package layout (ADR-0001/0002).
- SQLite (ADR-0003).
- Semantic/embedding search (keyword ranking first; measure before adding).
- Automatic provider fallback.
- Inline completion in editors.
