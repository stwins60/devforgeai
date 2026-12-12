# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- Optional Cloudflare Tunnel for the web platform (`docker-compose.cloudflare.yml`).
- Compose networks now separate the services: the tunnel reaches only the platform, the database network is internal, and the local dashboard is on its own network.

### Fixed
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
