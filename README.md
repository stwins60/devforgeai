<div align="center">

# DevForge AI

**Build faster. Learn continuously. Stay an engineer.**

An AI pair for your terminal and editor that lets you dial in *how much* it does for you —
and keeps an honest, private record of what you can do without it.

[![CI](https://github.com/stwins60/devforgeai/actions/workflows/ci.yml/badge.svg)](https://github.com/stwins60/devforgeai/actions/workflows/ci.yml)
![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)
![Node](https://img.shields.io/badge/node-%E2%89%A518.18%20(CLI)%20%7C%20%E2%89%A520.9%20(web)-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Status](https://img.shields.io/badge/status-alpha-orange)

<img src="docs/images/landing.png" alt="DevForge landing page" width="820">

</div>

---

## Why

AI coding tools make us faster, but if they write everything, it's easy to ship code you couldn't explain, debug or rebuild. Most tools give you one setting: *the answer*.

DevForge treats assistance as a dial, not a switch:

- **Learning a new codebase or technology?** Get guiding questions and hints first. Code is held back until you ask for more.
- **Shipping under pressure?** Switch to production mode and get complete, direct help.
- **Want to know whether you actually understood it?** `devforge verify` asks 1–3 questions about the code you just worked on, and only those results feed your competency profile. AI-assisted work is recorded as activity, not skill.

The rules live in code, not just in a prompt. A streaming output guard withholds code blocks above your current level. Independent and assessment modes never ask a model for solutions. An organisation policy can cap what a repository is allowed to loosen.

## Table of contents

- [What's in the box](#whats-in-the-box)
- [Project status](#project-status)
- [Quick start (2 minutes, no API key)](#quick-start-2-minutes-no-api-key)
- [Using a real model](#using-a-real-model)
- [Everyday workflow](#everyday-workflow)
- [Profiles (work and personal side by side)](#profiles-work-and-personal-side-by-side)
- [CI/CD: GitHub Actions, Jenkins, GitLab and more](#cicd-github-actions-jenkins-gitlab-and-more)
- [Assistance modes and levels](#assistance-modes-and-levels)
- [VS Code extension](#vs-code-extension)
- [Web platform (accounts and sync)](#web-platform-accounts-and-sync)
- [Local dashboard](#local-dashboard)
- [Security and privacy](#security-and-privacy)
- [Configuration](#configuration)
- [Architecture](#architecture)
- [Development](#development)
- [Documentation](#documentation)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)

## What's in the box

| Surface | What it does | Where |
|---|---|---|
| **CLI** (`devforge`) | Ask, hint, explain, review diffs (also for CI: SARIF, JUnit, GitLab Code Quality), switch between profiles, run tests through a permission system, verify understanding, see your skills, take hands-off assessments, refresh fading skills, run an agent that proposes patches (with checkpoints and undo), draft ADRs and postmortems, serve MCP | [`apps/cli`](apps/cli) |
| **VS Code extension** | Mentor sidebar, explain/review selection, explain the error under the cursor, hints, diff-preview-then-apply, opt-in inline completions (level 5+) | [`apps/vscode-extension`](apps/vscode-extension) |
| **Web platform** | Landing page, sign up / log in / log out, CLI device login, synced dashboard, settings and preferences applied by `devforge sync`, organisations (shared policy, opt-in anonymous insights) | [`apps/platform`](apps/platform) |
| **GitHub Action** | `uses: stwins60/devforgeai@v0.2.0`: PR review with code scanning, one updating PR comment and a job summary | [`action.yml`](action.yml) |
| **Local dashboard** | Zero-dependency, token-protected view of `~/.devforge` on 127.0.0.1 | [`apps/web`](apps/web) |
| **Core engine** | Shared by everything above: policy, output guard, context engine, secret redaction, providers, tool execution, storage, verification, competency | [`packages/core`](packages/core) |

## Project status

**Alpha (v0.x).** It's usable and has tests, but it's young. What is and isn't verified:

- ✅ **192 automated tests pass** (latest run: Linux, Node 22; CI covers Linux, macOS and Windows × Node 20/22):
  - core: 108
  - CLI: 36
  - VS Code extension: 17 (the bundled extension, run against a fake VS Code API)
  - local dashboard: 16
  - web platform end-to-end against PostgreSQL: 15, including the real CLI `login → sync → logout`, Settings and preferences applied by `sync`, and organisations
- ✅ The Anthropic provider is tested against a local stub of its streaming format. The OpenAI, Azure, Groq and Gemini presets are tested against stubs too: endpoints, auth headers, token parameter and model listing. None has been called live.
- ⚠️ **No evaluation against a live model has been done yet.** The quality of real mentor answers is unmeasured.
- ⚠️ The VS Code extension installs into a real VS Code server, but it hasn't been used in a real VS Code window.
- ⚠️ The web platform doesn't yet have email verification, password reset, MFA or SSO.

Exact details are in [`IMPLEMENTATION_STATUS.md`](docs/development/IMPLEMENTATION_STATUS.md) and [`KNOWN_LIMITATIONS.md`](docs/development/KNOWN_LIMITATIONS.md). Issues and PRs that close these gaps are very welcome.

## Quick start (2 minutes, no API key)

Requirements: **Node ≥ 18.18** (20 or 22 LTS recommended) and **git**.

```bash
npm install -g devforge-ai
```

Releases are published from GitHub Actions with [npm provenance](https://docs.npmjs.com/generating-provenance-statements). Each [GitHub Release](https://github.com/stwins60/devforgeai/releases) also has the package tarball and the VS Code extension (`.vsix`).

Or from source:

```bash
git clone https://github.com/stwins60/devforgeai.git
cd devforgeai
npm install
npm run build
npm link -w devforge-ai            # puts `devforge` on your PATH
```

Try it on any git repository with the built-in **mock provider**. It runs offline and is deterministic, so it doesn't need a key and isn't a real model:

```bash
cd /path/to/your/repo
devforge init --mode learning
devforge --provider mock ask "How should I add rate limiting to login?"
```

This is real output from the mock provider. The mode, level, files and destination are printed before anything is sent, and the code blocks are withheld because learning mode starts at level 2:

```text
mode learning · level 2 (Conceptual hints)
context: 2 files (~78 tokens) → mock/mock-mentor-1 · nowhere (mock provider, offline)

Mock mentor response (level 2).

I looked at: package.json, src/auth.service.ts.

Consider the problem in terms of inputs, outputs and failure modes.

> [DevForge] A code block was withheld at assistance level 2 (Conceptual hints). Ask for more help with `devforge hint` or `--assistance <level>`.

Validate the change with your test suite.

session ses_20261212_12a5139d · 923→85 tokens · 2 code block(s) withheld at level 2
next: `devforge hint` for more help · `devforge verify` to check your understanding
```

Then check your understanding and look at your profile:

```text
$ devforge verify
score 27% (model 53%, key-point check 0%, confidence 35%)
The answer is brief; explain why, not just what.
...
Recorded 2 verification result(s) as competency evidence. See `devforge skills`.

$ devforge skills
Competency profile  (only verification/independent results move proficiency; AI-assisted work is activity)
  System Architecture          insufficient evidence (early signal: developing) · confidence 18% · 1 result(s) · 0 assisted
  Debugging & Troubleshooting  insufficient evidence (early signal: foundational) · confidence 34% · 1 result(s) · 0 assisted
  TypeScript                   not assessed · confidence 0% · 0 result(s) · 3 assisted
```

## Using a real model

API keys come **only from environment variables**. DevForge refuses to load config files that contain secrets.

```bash
export ANTHROPIC_API_KEY=...          # default provider: anthropic, model claude-opus-5-5
devforge doctor                       # checks Node, git, config and whether a key is present
```

### Choosing a provider and model

| Provider | `id` | Key variable | Notes |
|---|---|---|---|
| Anthropic (default) | `anthropic` | `ANTHROPIC_API_KEY` | default model `claude-opus-5-5` |
| OpenAI | `openai` | `OPENAI_API_KEY` | |
| Azure AI Foundry / Azure OpenAI | `azure` | `AZURE_OPENAI_API_KEY` | needs `--base-url https://<resource>.openai.azure.com/openai/v1`; the model is your **deployment name** |
| Groq | `groq` | `GROQ_API_KEY` | |
| Google Gemini | `gemini` | `GEMINI_API_KEY` | uses Gemini's OpenAI-compatible endpoint |
| Ollama, vLLM, LM Studio, gateways | `openai-compatible` | optional | `--base-url http://localhost:11434/v1` |
| Offline demo | `mock` | none | not a real model |

```bash
devforge provider list                 # all providers, and whether each key is set
export GROQ_API_KEY=...
devforge provider models groq          # the models your key can use, straight from the provider
devforge provider set groq --model <model-id>
devforge provider show                 # what's in effect here and where data goes

# Azure: point at your resource and use the deployment name as the model
devforge provider set azure --base-url https://<resource>.openai.azure.com/openai/v1 --model <deployment>
```

DevForge doesn't guess default models for OpenAI, Azure, Groq or Gemini, because model ids change too often. Pick one from `devforge provider models`.

How settings are applied:
- The choice is saved in your user config (`~/.devforge/config.yaml`), never in the repository.
- Endpoints and key variable names are honoured only from your user config, so a repository can't redirect your code or your key.
- If a repository's `.devforge/config.yaml` pins a provider, it takes precedence there, and `provider set` tells you so.
- For one command, use `--provider <id> --model <model>`.
- In VS Code, run **DevForge: Choose Provider and Model**. It lists your key's models and stores keys in the OS keychain.

There is no silent fallback between providers. If the configured one fails, you get a clear error (exit code 4).

## Everyday workflow

```bash
devforge mode learning                   # set the project's default mode
devforge ask "Help me design the retry logic for the payment webhook"
devforge hint                            # one level more help (0 = questions … 6 = complete solution)
devforge ask "..." --assistance 6        # or ask for the full solution directly; it's never withheld indefinitely
devforge explain src/auth.service.ts --lines 20-80
devforge review --staged                 # or: --branch main
devforge test                            # runs the detected test command through the permission system
devforge verify                          # 1–3 questions about what you just did → competency evidence
devforge skills -v                       # your profile, with how each estimate was derived
devforge chat                            # interactive: /mode /hint /level /new /exit
devforge context "rate limiting"         # preview exactly which files would be sent (sends nothing)
devforge history                         # recent sessions
devforge refresh                         # skills due for a refresh; `devforge refresh <skill>` takes a short quiz
devforge assess                          # pick a task, solve it without AI, `devforge assess --submit` scores it by tests
devforge agent "why is the limiter slow?" # read-only repo tools; a proposed patch goes through `devforge apply` / `devforge undo`
devforge review --ci --format sarif      # CI: structured findings, exit 1 at --fail-on (default high)
devforge config set assistance.default_mode learning   # change one setting (config keys lists them)
devforge adr "Use Postgres for sessions" # draft an ADR (--write saves the next docs/adr/NNNN-*.md)
devforge data export -o backup.json      # everything DevForge keeps locally; `data purge` deletes it
```

Every command supports `--json` (one JSON document on stdout) and returns predictable exit codes:

| Exit code | Meaning |
|---|---|
| 0 | OK |
| 1 | Error |
| 2 | Usage |
| 3 | Config / not logged in |
| 4 | Provider |
| 5 | Permission denied |
| 6 | Blocked by assistance policy |
| 130 | Interrupted |

`--non-interactive` (implied in CI) denies anything that would need approval. The full contract is in [`CLI_SPEC.md`](docs/architecture/CLI_SPEC.md).

## Profiles (work and personal side by side)

A profile is a separate DevForge identity on the same machine: its own settings, platform login, synced
organisation policy, sessions and skill history. Use one per account or per context, and pick it per
terminal, so two terminals can work as two different people at once.

```bash
devforge profile create work --from default   # copy your current settings (never the login or history)
devforge --profile work login                 # log the work profile in to your company's DevForge
eval "$(devforge profile env work)"           # this terminal is now "work"  (PowerShell: devforge profile env work | Invoke-Expression)
devforge profile use work                     # …or make it the default for new terminals
devforge profile list                         # * marks the active one, with each profile's login
devforge --profile default ask "…"            # one command as another profile
```

`DEVFORGE_PROFILE` (this terminal, also set by `--profile`) wins over the saved default. Your existing
`~/.devforge` is the `default` profile, so nothing moves when you upgrade. An organisation policy
installed by IT (`~/.devforge/org-policy.yaml` or `DEVFORGE_ORG_POLICY`) applies to every profile;
the policy synced from the web belongs to the account that synced it.

## CI/CD: GitHub Actions, Jenkins, GitLab and more

`devforge review --ci` runs on any CI with Node 20+: no prompts, findings as `sarif`, `json`, `markdown`,
`junit` or `codequality`, several at once from one model call with `--output`, and exit code 1 at
`--fail-on`. On GitHub, use the Action:

```yaml
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: stwins60/devforgeai@v0.2.0
        with: { provider: anthropic, model: claude-opus-5-5 }
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
```

Elsewhere:

```bash
devforge --provider anthropic review --ci --branch origin/main --format markdown --fail-on high \
  --output junit=reports/devforge-junit.xml --output codequality=reports/gl-code-quality.json > review.md
```

Ready-to-copy pipelines for Jenkins, GitLab CI, Azure Pipelines, Bitbucket and CircleCI are in
[docs/integrations/CI.md](docs/integrations/CI.md); the GitHub details are in
[docs/integrations/GITHUB.md](docs/integrations/GITHUB.md).

## Assistance modes and levels

**Levels** (each mode has a default and a ceiling; `devforge hint` steps up one level):

| Level | Name | What you get |
|---|---|---|
| 0 | Independent | No implementation help |
| 1 | Guiding questions | Questions that point you in the right direction |
| 2 | Conceptual hints | Concepts and trade-offs; code withheld |
| 3 | Detailed guidance | Step-by-step guidance; code withheld |
| 4 | Pseudocode | Pseudocode blocks allowed |
| 5 | Partial implementation | Code blocks allowed, each truncated after 40 lines |
| 6 | Complete implementation | Everything |

**Modes:**

| Mode | Default → max level | For |
|---|---|---|
| `learning` | 2 → 6 | Guidance before solutions; you write the code |
| `guided` | 3 → 6 | Structured steps, plans and pseudocode |
| `pair` | 5 → 6 | Collaborative implementation with explained decisions |
| `independent` | 0 → 0 | No implementation help; feedback after you submit |
| `production` | 6 → 6 | Direct, complete help with no teaching interruptions |
| `assessment` | 0 → 0 | Solution-generating help disabled |
| `architect` | 3 → 6 | Challenge assumptions, compare designs, discuss trade-offs |
| `incident` | 6 → 6 | Restore service safely first; learn afterwards |
| `interview` | 1 → 2 | Practice: questions and feedback, not answers |

An organisation policy (`~/.devforge/org-policy.yaml`) can cap the maximum level or forbid modes. A repository's config can't override it.

## VS Code extension

```bash
npm run build && npm run package -w devforge-vscode
code --install-extension apps/vscode-extension/devforge-vscode-0.1.0.vsix
```

Click the **DevForge** icon in the activity bar to open the mentor sidebar. The extension adds:

- **Editor actions** (select code, then right-click):
  - *Explain Selected Code* (`Ctrl+Alt+E`)
  - *Review This Code*
  - *Explain This Error* (uses the diagnostics at the cursor)
  - *Give Me a Hint* (`Ctrl+Alt+H`)
- **Status bar:** shows the current mode, shared with the CLI.
- **API keys:** stored in the OS keychain via VS Code SecretStorage.
- **Applying code:** suggested code is never applied silently. You see a diff first, then confirm.

More detail is in [`apps/vscode-extension/README.md`](apps/vscode-extension/README.md).

## Web platform (accounts and sync)

<img src="docs/images/dashboard.png" alt="DevForge web dashboard showing competency profile, recent sessions and connected CLIs" width="820">

Run it with Docker. Postgres is included.

```bash
cp .env.example .env        # set POSTGRES_PASSWORD, e.g. $(openssl rand -hex 24)
docker compose up -d --build
# then open http://localhost:3000 → Sign up
```

To put it on the internet without opening ports, use the optional **Cloudflare Tunnel**:

1. In the Cloudflare dashboard, go to **Zero Trust → Networks → Tunnels**. Create a tunnel and add a public hostname, for example `devforge.example.com`, pointing to `http://platform:3000`.
2. In `.env`, set `CLOUDFLARE_TUNNEL_TOKEN=<token>` and `DEVFORGE_PUBLIC_URL=https://devforge.example.com`.
3. Start it:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.cloudflare.yml up -d --build
   ```

`DEVFORGE_PUBLIC_URL` has to match the hostname. Cookies become `Secure`, and form posts are checked against that origin. If it doesn't match, log-in and sign-up return 403.

The tunnel container is on a network that reaches only the platform. It can't reach the database or the local dashboard, so don't route those through it.

Connect the CLI and upload your progress:

```bash
devforge login --url http://localhost:3000   # prints a code; approve it in the browser (RFC 8628 device flow)
devforge sync                                 # sessions (metadata), competency evidence, project names
devforge sync --include-transcripts           # also conversation text (opt-in)
devforge logout                               # revokes this CLI's token on the server
```

**Settings page.** On the website, **Settings** lets each user choose their provider and model: Anthropic, OpenAI, Azure AI Foundry, Groq or Gemini, plus the Azure endpoint. `devforge sync` then writes that choice to `~/.devforge/config.yaml`; `--no-settings` skips it. API keys are never entered on, sent to or stored by the website: they stay in environment variables on your machine. The CLI checks synced settings again before using them:
- only the five hosted providers are accepted;
- an endpoint is accepted only for Azure, and only on an `https` Azure hostname.

So a compromised server can't redirect your code or your key somewhere else.

```bash
devforge sync --no-settings                   # upload only; keep your local model choice
```

<details>
<summary>What approving the CLI looks like</summary>
<br>
<img src="docs/images/device.png" alt="Device approval page: confirm the code shown in your terminal" width="640">
</details>

What gets uploaded, and when:

- **Only when you run `devforge sync`.** Nothing is uploaded automatically.
- **Never your local file paths.** Projects are sent by name only.
- **Conversation text only on request,** with `--include-transcripts`.
- **Only you can see it.** Data is scoped to your account.

Connected CLIs are listed on the dashboard, and you can revoke any of them there.

To serve it publicly, put it behind HTTPS and set `DEVFORGE_PUBLIC_URL=https://…`; session cookies then become `Secure` automatically. Design notes are in [ADR-0011](docs/adr/0011-web-platform-accounts.md).

## Local dashboard

If you don't want an account or anything leaving your machine:

```bash
devforge dashboard        # http://127.0.0.1:<port>/#token=…  (new token every run)
# or in Docker (compose still expects POSTGRES_PASSWORD in .env):
docker compose up -d --build dashboard && docker compose logs dashboard
```

It listens on 127.0.0.1 only and needs a token on every request. It uses a strict content security policy and is read-only, except that you can delete sessions. See [ADR-0009](docs/adr/0009-local-dashboard.md).

## Security and privacy

DevForge treats your repository and the model's output as **untrusted**:

| Risk | What DevForge does |
|---|---|
| Secrets reaching the model | `.env*`, keys, `*.pem`, Terraform state, `secrets/**` and anything in `.devforgeignore` are never read. File contents are scanned and secrets redacted before sending. `devforge context` shows exactly what would be sent. |
| Prompt injection in repo files | Repository content is wrapped as untrusted data. The model can't run tools. Assistance levels are computed in code, so model output can't raise them. |
| Dangerous commands | Commands run without a shell, and shell metacharacters are rejected. Each command gets a risk class (low, moderate or high). High-risk commands always need interactive approval. Infrastructure changes (`terraform apply`, `kubectl delete`, …) are blocked by default. |
| Leaking secrets to child processes | `*_KEY`, `*_TOKEN`, `*_SECRET`, `*_PASSWORD` and `AWS_*` variables are removed from the environment of anything DevForge runs. |
| Accountability | Every allow or deny decision is appended to `~/.devforge/audit.jsonl`. |
| Credentials in config | Keys come only from env vars (or the OS keychain in VS Code). Config files with secret-looking values are rejected. A repository's config can't change the provider URL or which env var holds the key. |
| Web accounts | scrypt password hashes. Session and CLI tokens are stored only as hashes. HttpOnly, SameSite cookies. Origin-checked forms. Uniform login errors and per-account throttling. Every query is scoped to the user. |

The full analysis is in [`THREAT_MODEL.md`](docs/security/THREAT_MODEL.md). To report a vulnerability, see [`SECURITY.md`](SECURITY.md).

## Configuration

`devforge init` writes `.devforge/config.yaml` (safe to commit), `.devforgeignore` and `DEVFORGE.md` (project instructions for the mentor).

Change one setting without editing YAML (validated before it's written; credential-like values are refused):

```bash
devforge config keys                                        # every setting and its type
devforge config set context.max_files 80                    # your user config (the active profile's)
devforge config set --project permissions.allowed_commands "[npm test]"   # the repository's config
devforge config get assistance.default_mode
devforge config unset context.max_files
```

Personal defaults (mode, assistance level, knowledge checks, session retention) can also be chosen on the
web platform's **Settings** page; `devforge sync` applies them.

```yaml
version: 1
assistance:
  default_mode: learning
context:
  max_files: 50
  exclude: ["*.pem", "*.tfstate", ".env*", "secrets/**"]
permissions:
  shell_execution: approval_required
  allowed_commands: ["npm test"]      # moderate-risk commands you pre-approve; high-risk ones always ask
security:
  allow_production_changes: false
```

Precedence, lowest to highest:

1. Built-in defaults
2. Your user config: `~/.devforge/config.yaml`, or the active profile's (`devforge config set …` edits it)
3. `.devforge/config.yaml` in the repository
4. Environment variables (`DEVFORGE_PROVIDER`, `DEVFORGE_MODEL`, `DEVFORGE_MODE`)
5. Command-line flags

The organisation policy then applies its limits on top of all of these.

| Env var | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `AZURE_OPENAI_API_KEY` / `GROQ_API_KEY` / `GEMINI_API_KEY` | Provider keys (or any name you set with `--api-key-env`) |
| `DEVFORGE_HOME` | Local data directory (default `~/.devforge`) |
| `DEVFORGE_PROFILE` | Profile for this terminal (see [Profiles](#profiles-work-and-personal-side-by-side)); `--profile` does the same per command |
| `DEVFORGE_PLATFORM_URL` | Default URL for `devforge login` |
| `DEVFORGE_ORG_POLICY` | Path to an organisation policy file |

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    CLI[devforge CLI]
    VSC[VS Code extension]
    DASH[Local dashboard]
  end
  subgraph Core["@devforge/core"]
    ENG[DevForgeEngine]
    POL[Assistance policy<br/>+ streaming output guard]
    CTX[Context engine<br/>ignore · rank · budget · redact]
    TOOLS[Tool executor<br/>no shell · risk · approval · audit]
    VER[Verification &<br/>competency]
    PROV[Providers<br/>Anthropic · OpenAI-compatible · mock]
  end
  STORE[(~/.devforge<br/>sessions · evidence · audit)]
  LLM[(Model API)]
  PLAT[Web platform<br/>Next.js]
  PG[(PostgreSQL)]

  CLI --> ENG
  VSC --> ENG
  DASH --> STORE
  ENG --> POL & CTX & TOOLS & VER & PROV
  PROV --> LLM
  ENG --> STORE
  CLI -- "login / sync (opt-in)" --> PLAT
  PLAT --> PG
```

Every surface uses the same engine, so policy, context and security rules behave the same everywhere. More detail is in [`SYSTEM_DESIGN.md`](docs/architecture/SYSTEM_DESIGN.md) and [`DATA_MODEL.md`](docs/architecture/DATA_MODEL.md).

```
apps/cli/               devforge CLI (commander)
apps/vscode-extension/  VS Code extension (esbuild bundle of the core)
apps/platform/          web platform (Next.js 16, React 19, Tailwind 4, PostgreSQL)
apps/web/               local dashboard (node:http, no framework)
packages/core/          shared engine
docs/                   PRD, design, CLI spec, threat model, ADRs, roadmap, testing strategy
```

## Development

```bash
npm install
npm run build          # core, local dashboard, CLI, VS Code extension
npm test               # build + all node:test suites
npm run typecheck
```

The web platform needs **Node ≥ 20.9**:

```bash
npm run platform:dev                       # needs DATABASE_URL pointing at a Postgres
# end-to-end tests against a running stack:
docker compose up -d db platform
DEVFORGE_PLATFORM_URL=http://localhost:3000 node --test apps/platform/test/e2e.test.mjs
```

Debug the VS Code extension with the **Run DevForge extension** launch configuration in `.vscode/launch.json`.

CI (`.github/workflows/ci.yml`) runs `npm ci`, `npm audit`, the type check and the tests on Linux and macOS with Node 20 and 22. A separate job runs the platform end-to-end tests against a Postgres service container. Dependencies are pinned to exact versions.

## Documentation

| Topic | Document |
|---|---|
| Product | [PRD](docs/product/PRD.md) · [MVP scope](docs/product/MVP.md) |
| Architecture | [System design](docs/architecture/SYSTEM_DESIGN.md) · [Data model](docs/architecture/DATA_MODEL.md) · [CLI spec](docs/architecture/CLI_SPEC.md) · [MCP](docs/architecture/MCP.md) |
| Product guides | [Skills](docs/product/SKILLS.md) · [Assessments](docs/product/ASSESSMENTS.md) · [GitHub review](docs/integrations/GITHUB.md) · [Other CI/CD](docs/integrations/CI.md) |
| Decisions | [ADRs 0001–0011](docs/adr) |
| Security | [Threat model](docs/security/THREAT_MODEL.md) · [Security policy](SECURITY.md) |
| Engineering | [Testing strategy](docs/development/TESTING_STRATEGY.md) · [Implementation status](docs/development/IMPLEMENTATION_STATUS.md) · [Known limitations](docs/development/KNOWN_LIMITATIONS.md) · [Backlog](docs/development/BACKLOG.md) · [Roadmap](docs/development/ROADMAP.md) |

## Roadmap

Next up (see [ROADMAP.md](docs/development/ROADMAP.md)):

- An evaluation suite run against real models: policy compliance, hint quality, grading consistency
- Web platform: email verification, password reset, MFA/SSO, data export and deletion from the web
- A GitHub PR-review app, remote sandboxes for assessments, and JetBrains/Neovim clients
- Homebrew and winget packages

## Contributing

Contributions are welcome: bug reports, docs, tests, new providers, editor integrations. Start with [`CONTRIBUTING.md`](CONTRIBUTING.md). Good first areas are anything in [`KNOWN_LIMITATIONS.md`](docs/development/KNOWN_LIMITATIONS.md) and [`BACKLOG.md`](docs/development/BACKLOG.md).

Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE)
