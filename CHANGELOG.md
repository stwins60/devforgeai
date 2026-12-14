# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.3.0] — 2026-12-14

### Added
- **Profiles** (`devforge profile list|show|create|use|env|delete`, global `--profile`, `DEVFORGE_PROFILE`). Each profile is a separate identity on the same machine, with its own settings, platform login, synced org policy, sessions and evidence. Pick one per terminal (`eval "$(devforge profile env work)"`), per command (`--profile work`), or as the default for new terminals (`profile use`). Your existing `~/.devforge` is the `default` profile, so nothing moves.
- **Settings from the command line:** `devforge config keys|get|set|unset [--project]`. Values are typed (`true`, `20`, `[npm test]`), the whole file is validated before it is written, comments are kept, and credential-like values are refused.
- **Preferences on the web Settings page:** default mode, default assistance level, knowledge checks and session retention. `devforge sync` applies them to your user config; fields left on "Not set" leave your local values alone.
- **More CI formats:** `devforge review --ci --format junit|codequality` (JUnit XML for Jenkins, Azure Pipelines, CircleCI, Bitbucket and GitLab test reports; GitLab Code Quality), and repeatable `--output <format>=<file>` to write several reports from one model call.
- **GitHub Action** (`uses: stwins60/devforgeai@vX`): installs the matching `devforge-ai`, reviews the pull request, uploads SARIF to code scanning, keeps one PR comment up to date, writes the job summary, and fails at `fail-on` after reporting.
- **CI/CD guide** (`docs/integrations/CI.md`) with pipelines for Jenkins, GitLab CI, Azure Pipelines, Bitbucket and CircleCI.

### Security
- A locally installed organisation policy (`~/.devforge/org-policy.yaml` or `DEVFORGE_ORG_POLICY`) applies to every profile, so switching profiles can't sidestep it. The policy synced from the web stays with the account that synced it.
- Keychain entries are per profile, so two profiles logged in to the same platform never share or overwrite a token. Older logins keep working.
- The web platform can set only the four preference keys above, each re-validated by the CLI. It cannot change permissions, endpoints or security settings, and assessment mode can't be made a default.
- Config writes (`config set`, `provider set`, `sync`, `profile use`) are atomic (temp file + rename), so two terminals writing at once can't leave a half-written file.

### Changed
- Install with `npm install -g devforge-ai`. The package is on npm with provenance from 0.2.0, and the website and README now show this command.

### Fixed
- VS Code inline completions never appeared when the workspace folder was opened through a symlink, such as macOS `/var` → `/private/var`, or a Windows 8.3 short name. The extension now resolves the file's real path before checking that it is inside the workspace.

## [0.2.0] — 2026-12-13

### Added
- **Agent loop** (`devforge agent`). The model explores the repo with read-only tools (list, read, search) that use the same exclusions and redaction as context, then answers. It may propose a patch. `devforge apply` applies it under the `file_write` permission after snapshotting the files to a checkpoint; `devforge undo` restores them.
- **Skills taxonomy.** Skills now have categories and parents. You can add your own in `~/.devforge/skills.yaml` or `.devforge/skills.yaml`. `devforge skills --taxonomy` lists them; `--infer` shows which skills a repository exercises (from dependencies, build files, CI and tests) and why.
- **Independent assessments** (`devforge assess`) and a **debugging simulator** (`devforge simulate`). You solve tasks without AI help, and they are scored only by tests. While one is active, every request is forced into assessment mode. Repositories can add their own tasks in `.devforge/assessments/*.yaml`.
- **Knowledge retention** (`devforge refresh`). It lists skills due for a refresh and runs short refresh quizzes. After a session, a "refresh due" prompt can appear, at most once every 20 hours. It can be snoozed or turned off.
- **Your data:** `devforge data export` and `devforge data purge`, plus optional automatic session pruning (`data.session_retention_days`).
- **CI review:** `devforge review --ci --format sarif|json|markdown --fail-on <severity>`, with a GitHub Actions recipe that uploads SARIF to code scanning.
- **MCP server** (`devforge mcp`). It exposes policy, context, ask, explain, review and competency tools to MCP clients, all under the assistance policy. There are no command, write or verification tools.
- **Architect and incident workflows:** `devforge adr` (numbered ADRs, optionally written), `devforge incident` and `devforge postmortem`.
- **VS Code:** opt-in inline completions, at assistance level 5 or above only and never in sensitive files. Toggle them with *DevForge: Toggle Inline Completions*.
- **Organisations on the web platform.** You create or join one with an invite code, and members are owners, admins or members. Admins edit an org policy on the web; `devforge sync` applies it, strictest value wins, so it can only tighten what your machine allows. Admins can see opt-in, anonymous skill aggregates, shown only when at least 3 people contribute.
- **Terminal:** code blocks and diffs are syntax-highlighted when colour is on.
- **Releases:** a *cut-release* workflow bumps the version everywhere, rolls this changelog, tags the release and publishes it. npm publishing supports trusted publishing (no stored token) or `NPM_TOKEN`.
- Windows support, tested in CI (`windows-latest` × Node 20/22). DevForge can now run `npm test` and other `.cmd`/`.bat` programs on Windows. It finds them on PATH only, never in the repo directory, and runs them through a quoted `cmd.exe` wrapper. Arguments containing characters `cmd.exe` would interpret are refused.
- Cross-platform build and test scripts: no `chmod`, `rm -rf` or shell glob expansion.

### Security
- The CLI's platform token is stored in the OS keychain where available: macOS Keychain, Linux Secret Service, or Windows DPAPI. It is passed on stdin, never on the command line, and is read back to verify it was saved; otherwise it falls back to the 0600 file. `DEVFORGE_CREDENTIAL_STORE=auto|keychain|file` controls this. On Windows, `~/.devforge` is restricted to the current user with `icacls`.
- Project config cannot loosen what the user allows. It cannot set `permissions.file_write: allow` or data retention, and patches can never touch `.git/`, `.devforge/`, `.devforgeignore` or sensitive files.
- Command risk checks normalise the program name: `curl.exe`, `PowerShell.EXE` and `rm.exe` were classified as moderate instead of high. Windows commands such as `del`, `rd`, `robocopy`, `reg`, `certutil`, `runas` and `mshta` are now covered.
- Sensitive-file patterns match case-insensitively. On Windows and macOS, `.ENV` or `Secrets/` previously got past `.env` and `secrets/**`.
- On Windows, user-supplied paths are canonicalised with the native realpath, so 8.3 short names and trailing dots resolve to the real file. Alternate-data-stream paths (`.env::$DATA`) are refused.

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
