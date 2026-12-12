# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [0.1.3] — 2026-12-12

### Fixed
- Web Settings no longer accepts a model from a different provider's family, for example OpenAI with `claude-opus-5-5`. That pairing used to fail later in the CLI with "model not found". The check covers `claude-*` (Anthropic), `gpt-*`, `chatgpt-*` and the o-series (OpenAI), and `gemini-*` (Google). Azure deployment names are free-form, so Azure is never flagged. Settings saved before this check now show a warning on the Settings page.
- `devforge sync` refuses such a setting and leaves your config unchanged, with a link to fix it. `devforge provider set` warns about a mismatch but doesn't block it, because custom gateways can serve other providers' models.

## [0.1.2] — 2026-12-12

### Changed
- `devforge sync` now says what to do next when there was nothing to do. If no projects exist on the machine yet, it suggests `devforge init` and `devforge ask`. If no model is saved on the web Settings page, it links to `<platform>/settings`.
- `sync --json`: `settings.status` is now `unavailable` (not `none`) when the platform has no Settings API; `none` means signed in with nothing saved.

## [0.1.1] — 2026-12-12

### Added
- Web platform **Settings** page for choosing provider and model (Anthropic, OpenAI, Azure AI Foundry, Groq, Gemini). `devforge sync` applies the choice after re-validating it locally; `--no-settings` skips it. Keys never leave your machine.
- Providers: `openai`, `azure` (Azure AI Foundry / Azure OpenAI), `groq` and `gemini`, alongside `anthropic`, `openai-compatible` and `mock`.
- New commands: `devforge provider list` and `devforge provider models [id]`, which lists the models your key can use.
- New VS Code command: **DevForge: Choose Provider and Model**.
- The web platform's landing page and empty dashboard show the one-line install from the GitHub Release.
- npm packaging: `npm run pack:cli` builds a self-contained `devforge-ai` package. A release workflow publishes on `v*` tags, and CI installs the packed CLI from a clean prefix.
- Optional Cloudflare Tunnel for the web platform (`docker-compose.cloudflare.yml`).
- Compose networks now separate the services: the tunnel reaches only the platform, the database network is internal, and the local dashboard is on its own network.

### Fixed
- `devforge provider set <id> --model <m>` ignored `--model`, because the global `--model` flag captured it.
- A CLI test assumed `/etc/hostname` exists, which isn't true on macOS.
- Sign-up, log-in and other form posts returned 403 in real browsers. The `Referrer-Policy: no-referrer` header made browsers send `Origin: null`. The policy is now `same-origin`, and `Origin: null` is accepted only when `Sec-Fetch-Site: same-origin` vouches for it.
- `safeResolve` resolves symlinks in the workspace root before checking a path. Before, a workspace under a symlinked path (for example the macOS temp folder) had its own files rejected.

## [0.1.0] — 2026-12-11

First public release (alpha).

### Added
- **Core engine:**
  - nine assistance modes with levels 0–6 and organisation policy limits
  - streaming output guard
  - context engine with ignore rules, ranking, token budget and secret redaction
  - Anthropic, OpenAI-compatible and mock providers
  - shell-free tool executor with risk classification, approvals and an audit log
  - local JSON store
  - knowledge verification and an evidence-based competency profile
- **CLI:** `init`, `mode`, `ask`, `chat`, `hint`, `explain`, `review`, `test`, `verify`, `skills`, `history`, `session`, `context`, `config`, `provider`, `doctor`, `dashboard`, `login`, `logout`, `sync`, `version`.
- **VS Code extension:** mentor sidebar, explain, review, explain error, hint, review changes, run tests with approval, diff-preview-then-apply, keys in SecretStorage.
- **Local dashboard:** listens on 127.0.0.1 only, token-protected; also runs in Docker.
- **Web platform:**
  - landing page; sign up, log in and log out
  - RFC 8628 device login for the CLI
  - opt-in sync and a synced dashboard
  - Docker Compose with PostgreSQL
- **Docs:** PRD, MVP, system design, data model, CLI spec, threat model, ADRs 0001–0011, roadmap and testing strategy.
