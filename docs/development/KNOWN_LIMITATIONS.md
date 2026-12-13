# Known Limitations (v0.1 slice)

Honest list of what the current implementation does **not** do, or does only partially.

## Product scope
- **No agentic file editing yet.** The model cannot read, write or patch files, and Production mode cannot "apply approved patches" — it answers with code you apply yourself. A file-write tool with diff preview, approval and checkpoints is the next core item.
- Not implemented (commands intentionally not registered): `login`, `logout`, `fix`, `plan`, `build`, `architect`, `learn`, `challenge`, `assess`, `model`, `permissions`, `mcp`, `update`. `debug` is available as a mode/prompt task but not as its own command. Use `--mode architect|incident` with `ask` meanwhile.
- No MCP server, cloud API, Next.js control plane, accounts, sync, organisations or billing.

## VS Code extension
- Not yet exercised in a real VS Code window: tests drive the bundled extension against a fake `vscode` module, and the webview script is only syntax-checked.
- No inline completions, no JetBrains/Neovim support.
- *Preview & apply* inserts at the cursor or replaces the selection in the active editor; it does not locate where code belongs or edit multiple files.
- Explain/review read the **saved** file; unsaved editor changes are not included (the extension warns).
- Verification answers use single-line input boxes.
- Bundle is ~2.7 MB (mostly the Anthropic SDK).

## Dashboard
- Local and mostly read-only: settings, mode and provider can't be changed from the UI; deleting a session is the only action (its evidence is kept, and the dialog says so).
- Anyone holding the token URL can read local session data while the server runs; a new token is generated each start.
- Docker: the container user must match the owner of `~/.devforge` (`DEVFORGE_UID`/`DEVFORGE_GID`, default 1000), otherwise reads fail with permission errors. Rebinding the published port to a non-loopback address in the compose file would expose the dashboard to the network behind only the token. The image was built and run on Linux (Docker Compose v5) only; Docker Desktop on macOS/Windows is untested.
- Session lists are not paginated and read every session file per request.
- Browser UI checked manually in headless Chromium only; browser auto-open and the Windows `start` path are untested.
- Knowledge retention is limited to a "refresh suggested" date per skill in `devforge skills`; no scheduled reassessment exercises yet.
- Practical simulators, assessments with executable checks, and learning paths are not built.

## Web platform (accounts)
- No email verification, password reset, MFA, OAuth/SSO, organisations, account deletion or data export yet. Signing up with an existing email says so (account enumeration via sign-up is possible).
- Rate limits are in-memory: per account for login, global for sign-up and device-code creation (route handlers don't see client IPs without a trusted proxy). They reset on restart and don't work across replicas.
- CSP covers framing/objects/base/form targets only; no nonce-based `script-src` yet.
- Sync is push-only and upserts; sessions deleted locally are not deleted on the server. There is no way to delete synced data from the UI yet (deleting the user row cascades, but there's no button).
- Session titles (derived from your question) are uploaded even without `--include-transcripts`.
- CLI credentials are a 0600 JSON file, not the OS keychain.
- Cloudflare Tunnel (`docker-compose.cloudflare.yml`):
  - What was tested: the compose files validate, a missing token fails clearly, and the network isolation was checked on Linux (the tunnel network reaches the platform only).
  - Not tested: a real tunnel against a Cloudflare account.
  - Rate limits: sign-up and device-code limits are global, so everyone using the public hostname shares them.
  - Recommended: add Cloudflare WAF or rate-limit rules in front of the tunnel.
- Tested via HTTP end-to-end tests and the real CLI against the Docker stack on Linux; pages were checked in headless Chromium (landing, login, signup). No accessibility audit, no load testing, no browser JS behaviour tested (the forms don't need JS).

## Assistance enforcement
- The output guard only recognises **fenced** code blocks. A model can still write unfenced code at low levels; this is a pedagogy control, not a security boundary.
- Level 5 ("partial implementation") is enforced as a per-block line cap (40 lines) plus prompt instructions — it cannot verify that the "meaningful parts" were left to the developer.
- Skill detection is keyword/extension based; the adaptive +1 level only applies in learning/guided modes once two or more verification results exist for the detected skill.

## Context & security
- Relevance ranking is keyword/path based (no symbol index, embeddings or dependency graph). Large monorepos read candidate files synchronously; very large repos will be slow.
- Secret detection is regex-based (no entropy analysis); novel token formats can slip through. Keep secrets out of tracked files and use `.devforgeignore`.
- A repository's `.devforge/config.yaml` can pre-approve *moderate* commands (e.g. `npm test`) whose scripts it controls. There is no trust-on-first-use prompt for repo allow-lists yet. High-risk commands can never be pre-approved.
- `security.secret_detection: false` is honoured unless an org policy requires detection.
- Local store permissions (0700/0600) are POSIX only; Windows ACLs are not set.
- `session delete` removes the transcript but leaves evidence records that reference it (they contain no code).

## Providers
- No live run against a real provider was performed during development (no API key in the build environment). The Anthropic path was verified against a local stub of the streaming wire format; quality of real mentor output is unevaluated. An AI evaluation suite (policy compliance, over-questioning, grading consistency) is designed in TESTING_STRATEGY but not built.
- No OS keychain integration: keys come from environment variables only.
- No model routing, cost accounting beyond token counts, or provider fallback (`fallback_enabled` maps only to Anthropic's same-provider refusal fallback when explicitly enabled).
- The OpenAI-compatible provider does not request JSON mode; verification relies on prompt + schema validation and fails cleanly if the model returns malformed JSON.

## Platform
- CI runs Linux and macOS × Node 20/22 (green), and Windows × Node 20/22 (added 2026-12-12). Locally tested on Linux with Node 18.19 and 22. Windows support covers command execution (`.cmd` shims via a quoted `cmd.exe` wrapper), path canonicalisation and case-insensitive secret matching; it has only been exercised in CI, not on a desktop.
- Windows: commands with arguments containing `% ! " ^ & | < > ( )` cannot be run through `.cmd`/`.bat` shims such as `npm` (refused, by design). Backslash paths are refused in commands; use forward slashes (`./tools/run.exe`). The symlink-escape test is skipped when symlinks can't be created (no Developer Mode).
- npm workspaces are used instead of pnpm/Turborepo (ADR-0001). Packages are not published; `npm install -g devforge-ai`, Homebrew and winget distribution are not set up (names are not reserved).
- The terminal UI is plain readline with line-level colouring; no Ink TUI, diff viewer or syntax highlighting.
