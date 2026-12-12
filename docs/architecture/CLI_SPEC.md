# DevForge CLI — Command Specification

Binary: `devforge` (npm package `devforge-ai`). Runtime: Node ≥18.18 (20/22 LTS recommended; Node 18 is end-of-life).

Status legend: ✅ implemented in slice · 🗓 planned.

## Global flags

| Flag | Meaning |
|---|---|
| `--json` | Machine-readable output on stdout; errors as JSON on stderr; no streaming text, no colours |
| `--non-interactive` | Never prompt. Unapproved actions are denied (exit 5). Implied when stdin is not a TTY |
| `--cwd <dir>` | Repository directory (default: current directory; repo root resolved via `git rev-parse`) |
| `--provider <id>` | Override provider for this invocation (`anthropic`, `openai`, `azure`, `groq`, `gemini`, `openai-compatible`, `mock`) |
| `--model <name>` | Override model |
| `-m, --mode <mode>` | Assistance mode for this invocation (does not change the stored project mode) |
| `--verbose` | Show policy reasoning, per-file context selection and competency derivations on stderr (never prompts, file contents or keys) |
| `--dry-run` | Show what would happen (context manifest, policy, command decision) without calling a model or running commands |

There is intentionally **no `--yes`**. Pre-approval must be explicit in `permissions.allowed_commands` or given interactively.

## Commands

| Command | Status | Description |
|---|---|---|
| `devforge init [--force]` (+ global `--provider/--model/--mode` as project defaults) | ✅ | Create `.devforge/config.yaml`, `.devforgeignore`, `DEVFORGE.md`; detect languages; never overwrite without `--force` (and never overwrites `DEVFORGE.md`) |
| `devforge mode [name]` | ✅ | Show or set the project mode: `learning`, `guided`, `production`, `independent` (others 🗓) |
| `devforge ask "<question>" [--mode m] [--assistance 0-6] [--files a,b]` | ✅ | Context-aware question, streamed, policy-guarded |
| `devforge chat [--mode m]` | ✅ | Readline REPL; same pipeline per turn; `/mode <m>`, `/hint [n]`, `/level <n>`, `/new`, `/exit` |
| `devforge hint [--level N]` | ✅ | Escalate the last session by one level (or to N), within ceilings |
| `devforge explain <file> [--lines a-b]` | ✅ | Explain a file inside the repo; sensitive/outside-repo paths refused |
| `devforge review [--staged] [--branch <base>]` | ✅ | Review working tree (default), staged, or `base...HEAD` diff |
| `devforge test [-- <command…>]` | ✅ | Run detected or given validation command through the permission engine |
| `devforge verify [--session id] [--answers-file f]` | ✅ | Contextual knowledge verification for a session; records evidence |
| `devforge skills` | ✅ | Competency profile with band, confidence, evidence count, derivation |
| `devforge history [--limit n]` | ✅ | Recent sessions for this project |
| `devforge session list\|show <id>\|delete <id>` | ✅ | Manage local sessions |
| `devforge context "<query>"` | ✅ | Preview the exact context that would be sent (included, excluded+reason, redactions, tokens) |
| `devforge config show` | ✅ | Effective merged config with source of each layer |
| `devforge provider show\|set <id> [--model m] [--base-url u] [--api-key-env VAR]` | ✅ | Configure provider in user-global config (keys never stored). Hosted presets other than anthropic require `--model`; `azure` and `openai-compatible` take `--base-url`. Hosted endpoints must be https (http is allowed only for localhost and for keyless `openai-compatible`). Reports when a project config, env or flag overrides the choice in this directory (JSON: `overriddenHere`). |
| `devforge provider list` | ✅ | Supported providers, key variable and whether it is set, default endpoint and model |
| `devforge provider models [id] [--base-url u]` | ✅ | Ask the provider which models the key can use (`GET /models`, or the Anthropic Models API). Sends no code. JSON: `{ provider, destination, models:[{id, displayName?, ownedBy?}] }` |
| `devforge dashboard [--port n] [--no-open]` | ✅ | Local web dashboard on 127.0.0.1 with a per-run token (URL fragment); `--json` prints `{url}`; runs until Ctrl+C |
| `devforge login [--url u] [--force]` | ✅ | Connect to a DevForge web account via device login (RFC 8628): prints a code, opens the browser, waits for approval. URL: `--url` › `DEVFORGE_PLATFORM_URL` › previous login › `http://localhost:3000`; https required except localhost. Token saved to `~/.devforge/credentials.json` (0600) |
| `devforge logout` | ✅ | Revoke this CLI's token on the platform and delete the local credentials |
| `devforge sync [--include-transcripts] [--no-settings]` | ✅ | Upload projects (id + name only), sessions (metadata; message text only with `--include-transcripts`) and evidence. Then apply the provider/model saved on the web Settings page to the user config, re-validated locally (hosted presets only; endpoint only for Azure on an https Azure hostname). Global `--dry-run` shows counts and what would change. JSON: `settings: null \| {status: none\|unavailable\|unchanged\|applied\|would_apply\|rejected, provider, model, baseUrl?, previous?, reason?}` |
| `devforge doctor` | ✅ | Environment checks: Node version, git, repo, config validity, provider key presence |
| `devforge version` | ✅ | Version info |
| `fix`, `plan`, `build`, `architect`, `learn`, `challenge`, `assess`, `model`, `permissions`, `mcp`, `update` | 🗓 | Not registered until implemented (no placeholders) |

## Exit codes

| Code | Name | When |
|---|---|---|
| 0 | OK | Success |
| 1 | ERROR | Unexpected/internal error |
| 2 | USAGE | Invalid arguments or flags |
| 3 | CONFIG | Config missing/invalid, not a git repo where required, secret found in config |
| 4 | PROVIDER | Provider not configured, missing key, network/API error |
| 5 | PERMISSION_DENIED | Command or file access denied by permission engine |
| 6 | POLICY_BLOCKED | Assistance policy forbids the request (e.g. level 0, forbidden mode) |
| 130 | INTERRUPTED | SIGINT |

## JSON contract

With `--json`, stdout carries exactly one JSON document and nothing else; progress/status text is suppressed. Errors go to stderr as one JSON object and the process exits non-zero:

```json
{ "error": { "code": "permission_denied", "message": "…", "hint": "…", "exitCode": 5 } }
```

`code` values: `usage`, `config_invalid`, `config_secret_detected`, `not_initialized`, `not_a_repository`, `provider_unavailable`, `provider_error`, `permission_denied`, `policy_blocked`, `path_outside_workspace`, `sensitive_file`, `not_found`, `not_authenticated` (exit 3), `platform_error` (exit 1), `interrupted`, `internal`.

Success shapes (stable within a major version):

| Command | stdout JSON |
|---|---|
| ask / explain / review / hint | `{ sessionId, mode, level, levelName, modelCalled, text, guard:{withheldBlocks,truncatedBlocks,withheldLines}, context:{included[],excluded[]}, usage:{inputTokens,outputTokens}, provider, model }` — `modelCalled:false` + exit 6 when the assistance policy refused the request |
| context | `{ destination, budgetTokens, totalTokens, included:[{path,tokens,score,redactions,truncated}], excluded:[{path,reason}], candidates }` |
| test | `{ argv, exitCode, signal, stdout, stderr, truncated, timedOut, durationMs, classification:{risk,reason,production}, approval, passed }` (stdout/stderr tails, 20 kB each) |
| verify | `{ verifySessionId, sourceSessionId, results:[{question,skill,score,confidence,modelScore,deterministicScore,feedback,missedPoints}] }` — `score:null` means "not demonstrated" (skipped) |
| skills | `{ profiles:[{skill,name,proficiency,insufficientEvidence,confidence,weightedScore,qualifyingEvidence,aiAssistedActivity,lastDemonstrated,refreshDue,derivation}] }` |
| mode | `{ mode, defaultLevel, maxLevel, description }` |
| history / session list | `[{ id, kind, mode, level, createdAt, title, turns, skills }]` |
| init | `{ root, isGitRepo, created[], skipped[] }` |
| doctor | `{ ok, checks:[{check,status,detail}] }` (exit 3 when any check fails) |
| login | `{ loggedIn, email, url, alreadyLoggedIn? }` (prompt text on stderr) |
| logout | `{ loggedOut, wasLoggedIn, revokedOnServer? }` |
| sync | `{ synced, url, projects, sessions, evidence, transcripts }`; with `--dry-run`: `{ dryRun:true, … }` |
