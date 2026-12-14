# Implementation Status

_Last updated: 2026-12-14 — milestone: **profiles, settings and CI integrations** (unreleased; 0.2.0 shipped the P1 + P2 backlog)._

Legend: ✅ implemented and covered by automated tests · 🟡 implemented, partially tested or with caveats · ⬜ not started.

## Vertical-slice acceptance (spec §54)

| # | Capability | Status | Evidence |
|---|---|---|---|
| 1 | Install/run the CLI locally | ✅ | `npm run build`; `apps/cli/dist/src/index.js`; `npm link -w devforge-ai` |
| 2 | Initialise an existing git repo | ✅ | `devforge init` — CLI test `init creates config…` |
| 3 | Configure an approved AI provider | ✅ | `provider set/show`, `doctor`; Anthropic (official SDK), OpenAI-compatible (fetch/SSE), mock. Provider tests use stubs; **no live call to a real provider was made during development** (no key available) — the Anthropic path was exercised against a local wire-format stub via `ANTHROPIC_BASE_URL` |
| 4 | Select Learning / Guided / Production mode | ✅ | `devforge mode`, `--mode`; all 9 modes defined |
| 5 | Ask a technical question | ✅ | `devforge ask` |
| 6 | Retrieve relevant repository context | ✅ | context engine tests (relevance, exclusions, redaction, budget, gitignore) |
| 7 | Streaming AI response | ✅ | streaming through provider → output guard → renderer; chunk-boundary tests |
| 8 | Progressively greater assistance | ✅ | `hint`, `hint --level`, `--assistance`; engine test re-attaches context and stops at max |
| 9 | Explain a selected source file | ✅ | `explain <file> [--lines]`; sensitive + traversal + symlink refusal tests |
| 10 | Review an existing code change | ✅ | `review [--staged|--branch]`; sensitive files dropped from diff; unsafe refs refused |
| 11 | Execute an approved validation command | ✅ | `devforge test`; decision chain, no shell, env scrub, timeout, audit tests |
| 12 | Contextual knowledge verification | ✅ | `verify [--answers-file]`; schema-validated questions/grades; deterministic + model grading |
| 13 | Store session + competency evidence locally | ✅ | `~/.devforge` store; `history`, `session show/delete`, `skills` |

## Components

| Component (spec §7) | Location | Status |
|---|---|---|
| Configuration (precedence, org ceilings, secret rejection) | `packages/core/src/config` | ✅ |
| Assistance modes, policy engine, output guard | `packages/core/src/assistance` | ✅ |
| Repository context engine | `packages/core/src/context` | ✅ (keyword ranking; no semantic search/symbol index) |
| Security: secret redaction, sensitive files | `packages/core/src/security` | ✅ (regex-based) |
| AI provider abstraction | `packages/core/src/providers` | ✅ anthropic / openai / azure / groq / gemini (presets over the OpenAI-compatible adapter) / openai-compatible / mock; `provider list`, `provider models`. Azure, Groq and Gemini were tested against stubs only, not live APIs. |
| Secure tool execution (shell commands) | `packages/core/src/tools` | ✅ |
| Agent loop: read-only repo tools, patch planning/apply, checkpoints, undo | `packages/core/src/agent` | ✅ |
| Assessments + debugging simulator (deterministic validators) | `packages/core/src/assessment` | ✅ local only (no sandbox) |
| CI review (SARIF/JSON/Markdown) | `packages/core/src/review` | ✅ |
| Org policy sync (strictest-wins merge) | `packages/core/src/config/org-policy.ts` | ✅ |
| Local persistence | `packages/core/src/storage` | ✅ JSON/JSONL (ADR-0003) |
| Knowledge verification | `packages/core/src/knowledge` | ✅ |
| Competency profile, skills taxonomy + inference, retention scheduler | `packages/core/src/competency` | ✅ |
| Mentor prompts (versioned) | `packages/core/src/prompts` | ✅ `PROMPT_VERSION` recorded per session |
| Engine (shared orchestration) | `packages/core/src/engine` | ✅ |
| CLI | `apps/cli` | ✅ commands listed in CLI_SPEC; readline UI with ANSI code/diff highlighting; credentials in the OS keychain (🟡 real keychains untested) |
| MCP server (`devforge mcp`) | `apps/cli/src/commands/mcp.ts` | ✅ stdio |
| VS Code extension | `apps/vscode-extension` | ✅ mentor sidebar (streaming chat, mode switch, hint, verify), explain selection, review selection/uncommitted/staged, explain error (diagnostics), run validation (modal approval), context preview, keychain API keys, diff-preview-then-apply, status bar; packaged `.vsix` installs in VS Code 1.135 server; 🟡 inline completions (opt-in, fake-`vscode` tests only) |
| Local web dashboard | `apps/web`, `devforge dashboard` | ✅ overview, competency, sessions (detail + delete), AI usage insights, command audit; 127.0.0.1 + per-run token + Host check + strict CSP; Docker Compose (`docker-compose.yml`) |
| Remote sandboxes, worker, billing | — | ⬜ |

## Web platform (ADR-0011) — added 2026-12-10

| Item | Status |
|---|---|
| Landing page, sign up, log in, log out (`apps/platform`, Next.js 16 + PostgreSQL 17) | ✅ |
| CLI device login (`devforge login`), `devforge logout`, `devforge sync` | ✅ |
| Synced dashboard (totals, competency profile, recent sessions, mode usage, connected CLIs + revoke) | ✅ |
| Docker Compose: `db` + `platform` (+ `dashboard`) | ✅ |
| Organisations: invite codes, roles, web-edited policy synced to the CLI, opt-in k≥3 insights (2026-12-13) | ✅ |
| Email verification, password reset, MFA, SSO | ⬜ |

## Test results (actually executed)

**2026-12-14** (profiles, settings, CI integrations), Node v22.24.0 / Linux:
- `npm test`: **177 passed, 0 failed** (core 108, web 16, CLI 36, VS Code 17). New: profiles (isolation, env vs saved default, safe delete, per-profile sessions), `config get/set/unset/keys` (typed values, validation, secret refusal, comments kept, `--project`), web preferences applied by sync against a fake server, `review --ci --output` with JUnit and Code Quality, XML escaping.
- `npm run typecheck`: clean.
- Platform end-to-end against a throwaway `docker compose -p devforge-test` stack (fresh build, migration `004_user_preferences.sql` applied): **15 passed, 0 failed**, now including the preferences form (CSRF, login, value checks, `assessment` refused) and the real CLI sync applying them.
- GitHub Action: its review step was run locally with bash against a scratch repository with a remote, a depth-1 clone and the mock provider: the clone was unshallowed, the base fetched, one review wrote SARIF, JSON, Markdown and JUnit, `exit` was 0 at `fail-on high` and 1 at `fail-on medium`, and a base name with `;` was refused. The SARIF upload and PR comment steps have not run on GitHub yet.
- Not run: the Jenkins / GitLab / Azure / Bitbucket / CircleCI pipelines in `docs/integrations/CI.md`.

**2026-12-13** (P1 + P2), Node v22.24.0 / Linux:
- `npm test`: **169 passed, 0 failed** (core 104, web 16, CLI 32, VS Code 17).
- `npm run typecheck`: clean.
- Platform end-to-end against a throwaway `docker compose -p devforge-test up db platform` stack (fresh build, includes migration `003_orgs.sql`): **15 passed, 0 failed**. The new test covers organisations: CSRF, one org per user, invite codes, role checks, policy validation, `/api/v1/org`, the k≥3 insight threshold including opt-out, removing members, leaving and deleting.
- Not run: CI on macOS/Windows for these commits (not pushed yet), real OS keychains, VS Code inline completions in a real window, the `cut-release`/`release` workflows.

Earlier results:

`npm test` on Node v22.24.0 / Linux, 2026-12-12 — **128 passed, 0 failed** (core 78, web 16, CLI 18, VS Code 16); core also passes on Node v18.19.1. On 2026-12-11, a fresh clone on Node v18.19.1 and v22.24.0 gave 114. (Earlier reports said 116: running `node --test <dir>` also counted two helper modules, `helpers.js` and `fake-vscode.cjs`, as passing test files. Test scripts now list `*.test.*` files explicitly, which also fixes Node 22, where directory arguments are no longer accepted.)

- `@devforge/core`: 78 (Windows command planning, `.exe`-suffix risk classification, case-insensitive sensitive files; output guard, policy, security, config, context, tools/executor, providers, engine end-to-end, verification, competency)
- `@devforge/web`: 16 (token/Host/CSP/headers, traversal, API shapes, delete, no directory creation on unknown ids, container mode)
- `@devforge/platform` end-to-end (2026-12-10, Node 22 against `docker compose up db platform`): **14 passed, 0 failed** (13th and 14th added and run 2026-12-12) — landing/auth pages, Settings (login required, provider/model/Azure-endpoint validation incl. lookalike hosts and model-family mismatches, CSRF, no key field) and `sync` applying it to the CLI config (`--no-settings` respected), dashboard requires login, CSRF (cross-origin, Origin-less and cross-site `Origin: null` posts → 403; same-origin `Origin: null` accepted), validation, signup → dashboard → logout kills the server session → login, uniform login errors, open-redirect attempts, per-account throttle, device flow approve/deny/single-use, sync auth/validation/idempotence/tenant isolation, token revoke, and the real CLI `login → sync → logout` (credentials file 0600, project root path not uploaded). Not part of `npm test` (needs Postgres); CI job `platform` runs it. Browser check (2026-12-12, headless Chromium through the Cloudflare Tunnel): a sign-up form post now reaches validation. Before the fix, the `no-referrer` policy made Chromium send `Origin: null`, and the post got 403.
- Docker (manual, 2026-12-10): `docker compose build` + `up` against a scratch `DEVFORGE_HOME` — container healthy, listener on host `127.0.0.1` only, page 200, API 401 without token / 403 with a foreign Host / 200 with token, session DELETE persisted to the mounted store
- `devforge-ai` CLI black-box: 17 (exit codes, `--json` contract, non-interactive denial, init, mode/hint/history/session, verify, explain refusals, independent-mode exit 6, dashboard start/auth/shutdown, provider set/list with hosted presets and override notice)
- `devforge-vscode`: 16 — the **bundled** extension loaded against a fake `vscode` module: command registration matches `package.json`, CSP, webview protocol, learning-mode withholding, hint, explain selection/error, sensitive-file refusal, shared mode, diff-then-apply approval, run-tests approval, verification evidence, SecretStorage key use, provider/model picker (saves to user config, warns on project override), malformed-message rejection.
- `npm run typecheck`: clean. `npm audit`: 0 vulnerabilities.
- `.vsix` installed successfully with the VS Code 1.135 server CLI into a throwaway extensions dir.
- Dashboard views rendered in headless Chromium (light/dark/390 px) with no CSP/console errors — manual check, not an automated test.

Not covered by automated tests: the extension running inside a real VS Code window (no display on the build host), the webview script's DOM rendering (`media/main.js`, syntax-checked only), dashboard browser UI behaviour, interactive CLI approval prompts, `chat` REPL, Ctrl+C cancellation, Windows on a real desktop (only CI).

## Next milestone

Cut 0.3.0 with the release workflow and run the Action on a real pull request; try the extension in a real VS Code window; a live provider evaluation run. See [BACKLOG.md](BACKLOG.md).
