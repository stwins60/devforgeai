# DevForge CLI — Command Specification

Binary: `devforge` (npm package `devforge-ai`). Runtime: Node ≥18.18 (20/22 LTS recommended; Node 18 is end-of-life).

Status legend: ✅ implemented in slice · 🗓 planned.

## Global flags

| Flag | Meaning |
|---|---|
| `--json` | Machine-readable output on stdout; errors as JSON on stderr; no streaming text, no colours |
| `--non-interactive` | Never prompt. Unapproved actions are denied (exit 5). Implied when stdin is not a TTY |
| `--cwd <dir>` | Repository directory (default: current directory; repo root resolved via `git rev-parse`) |
| `-P, --profile <name>` | Use this profile for this command (same as `DEVFORGE_PROFILE=<name>`). Unknown profile: exit 1 before any work |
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
| `devforge review [--staged] [--branch <base>] [--ci --format <f> --output <f>=<file>… --fail-on <severity\|none>]` | ✅ | Review the working tree (default), staged changes, or the `base...HEAD` diff. `--ci` prints only structured findings in `--format`: `sarif` (2.1.0), `json`, `markdown` (the default), `junit` (findings at or above `--fail-on` are failing test cases) or `codequality` (GitLab). `--output` (repeatable) writes more formats to files from the same model call; a bad spec or the same file twice is a usage error. Findings in files outside the diff are dropped. Exits 1 when a finding reaches `--fail-on` (default `high`). See `docs/integrations/GITHUB.md` and `docs/integrations/CI.md` |
| `devforge test [-- <command…>]` | ✅ | Run detected or given validation command through the permission engine |
| `devforge verify [--session id] [--answers-file f]` | ✅ | Contextual knowledge verification for a session; records evidence |
| `devforge skills [--taxonomy] [--infer]` | ✅ | Competency profile with band, confidence, evidence count and derivation. `--taxonomy` lists the built-in skills plus `~/.devforge/skills.yaml` and `.devforge/skills.yaml`. `--infer` shows which skills the repository exercises, and why (see `docs/product/SKILLS.md`) |
| `devforge refresh [skill] [-n 1-3] [--answers-file f] [--snooze days] [--off\|--on]` | ✅ | Knowledge retention: list skills due for a refresh, or take a short refresh quiz for one. After a session, a dismissible "refresh due" prompt can appear (at most once every 20 h; `--off` disables it) |
| `devforge assess [target] [--submit\|--abandon]` | ✅ | Independent assessment: a task solved without AI help and scored only by its tests. Built-in tasks run in `~/.devforge/assessments/<id>/`; repositories can add tasks in `.devforge/assessments/*.yaml`. While an assessment is active, every request is forced into `assessment` mode (see `docs/product/ASSESSMENTS.md`) |
| `devforge simulate [target] [--submit\|--abandon]` | ✅ | Debugging simulator: fix a simulated incident locally without AI help, scored by tests |
| `devforge agent <task> [--max-steps 1-20] [--no-apply] [-a level]` | ✅ | Agent loop. The model uses read-only tools (`list_files`, `read_file`, `search`, with the same exclusions as context), then answers. A proposed unified-diff patch can be applied under the `file_write` permission |
| `devforge apply [-s session]` | ✅ | Apply the patch proposed in an agent session. Files are snapshotted to a checkpoint first; the patch is refused for paths outside the repo, `.git/`, `.devforge/`, sensitive files and symlink escapes |
| `devforge undo [checkpoint] [--list] [--force]` | ✅ | Restore the files changed by the last applied patch, or by a given checkpoint. Refused when the files changed after the patch, unless `--force` |
| `devforge adr <decision> [--write]` | ✅ | Architect mode: draft an ADR grounded in the repository. `--write` saves it as the next `docs/adr/NNNN-<title>.md`, with approval and a checkpoint |
| `devforge incident <symptoms>` | ✅ | Incident mode: restore service safely first (evidence → hypotheses → safe mitigation → verification) |
| `devforge postmortem [-s session] [--write]` | ✅ | Blameless postmortem from an incident session. `--write` saves it as `docs/postmortems/YYYY-MM-DD-<title>.md` |
| `devforge data export [-o file]` | ✅ | Export local sessions, evidence, audit log and state as JSON. Credentials and config are excluded; the file is created with mode 0600 and never overwrites an existing file |
| `devforge data purge --older-than <days> [--project] \| --project \| --all [--confirm]` | ✅ | Delete local history. Config and credentials are kept. Non-interactive use needs `--confirm`; interactive use asks you to type `purge`. Automatic pruning: `data.session_retention_days` in the user config |
| `devforge mcp` | ✅ | Model Context Protocol server on stdio, with tools for policy, context, ask, explain, review and competency, all under the assistance policy. It has no command, write or verification tools (see `docs/architecture/MCP.md`) |
| `devforge history [--limit n]` | ✅ | Recent sessions for this project |
| `devforge session list\|show <id>\|delete <id>` | ✅ | Manage local sessions |
| `devforge context "<query>"` | ✅ | Preview the exact context that would be sent (included, excluded+reason, redactions, tokens) |
| `devforge config show` | ✅ | Effective merged config with source of each layer |
| `devforge config keys` | ✅ | Every setting `config set` accepts, with its type (derived from the config schema) |
| `devforge config get\|set\|unset <key> [value] [--project]` | ✅ | Read or change one setting in the active profile's user config (or, with `--project`, the repository's `.devforge/config.yaml`, which must exist). Values are parsed as YAML (`true`, `20`, `[npm test, make]`). The whole file is validated before writing (invalid: exit 3); credential-like values are refused (exit 3); personal keys (`data.*`) can't go in a project config (exit 2). Comments are kept; writes are atomic |
| `devforge profile list\|show` | ✅ | Profiles and which one is active here (`env`: DEVFORGE_PROFILE/--profile, `file`: saved default, `default`), with each profile's login email (never the token) |
| `devforge profile create <name> [--from <profile>] [--use]` | ✅ | New profile under `~/.devforge/profiles/<name>` (names: 1-32 of `a-z 0-9 - _`). `--from` copies that profile's user config only, never its login or history |
| `devforge profile use <name>` | ✅ | Make a profile the default for new terminals (`~/.devforge/active-profile`). Warns when this terminal's DEVFORGE_PROFILE still points elsewhere |
| `devforge profile env <name> [--shell sh\|fish\|powershell\|cmd]` | ✅ | Print the line that switches this terminal: `eval "$(devforge profile env work)"` |
| `devforge profile delete <name> [--yes]` | ✅ | Delete a profile and its local data. Refused for `default`, for the active profile, and while it is logged in (log out first so the token is revoked). Non-interactive use needs `--yes` (exit 5 otherwise) |
| `devforge provider show\|set <id> [--model m] [--base-url u] [--api-key-env VAR]` | ✅ | Configure provider in user-global config (keys never stored). Hosted presets other than anthropic require `--model`; `azure` and `openai-compatible` take `--base-url`. Hosted endpoints must be https (http is allowed only for localhost and for keyless `openai-compatible`). Reports when a project config, env or flag overrides the choice in this directory (JSON: `overriddenHere`). |
| `devforge provider list` | ✅ | Supported providers, key variable and whether it is set, default endpoint and model |
| `devforge provider models [id] [--base-url u]` | ✅ | Ask the provider which models the key can use (`GET /models`, or the Anthropic Models API). Sends no code. JSON: `{ provider, destination, models:[{id, displayName?, ownedBy?}] }` |
| `devforge dashboard [--port n] [--no-open]` | ✅ | Local web dashboard on 127.0.0.1 with a per-run token (URL fragment); `--json` prints `{url}`; runs until Ctrl+C |
| `devforge login [--url u] [--force]` | ✅ | Connect to a DevForge web account via device login (RFC 8628): prints a code, opens the browser, waits for approval. URL: `--url` › `DEVFORGE_PLATFORM_URL` › previous login › `http://localhost:3000`; https required except localhost. Token saved to the active profile's `credentials.json` (0600) or the OS keychain (one entry per profile) |
| `devforge logout` | ✅ | Revoke this CLI's token on the platform and delete the local credentials |
| `devforge sync [--include-transcripts] [--no-settings]` | ✅ | Upload projects (id + name only), sessions (metadata; message text only with `--include-transcripts`) and evidence. Then apply the provider/model saved on the web Settings page to the user config, re-validated locally (hosted presets only; endpoint only for Azure on an https Azure hostname). If you belong to an organisation on the platform, sync also downloads its policy, validates it again locally and saves it as `~/.devforge/org-policy.synced.yaml`. That file is merged with any local `org-policy.yaml`, strictest value wins, so it can only tighten. It is removed once you leave the organisation. Preferences from the web Settings page (default mode, default level, knowledge checks, session retention) are applied to the user config too: only those keys, re-validated locally, and fields left unset on the web leave local values alone. Global `--dry-run` shows counts and what would change. JSON: `settings: null \| {status: none\|unavailable\|unchanged\|applied\|would_apply\|rejected, provider, model, baseUrl?, previous?, reason?}`; `preferences: null \| {status: none\|unavailable\|unchanged\|applied\|would_apply\|rejected, changed?: ["key=value"], reason?}`; `org: {status: none\|unavailable\|unchanged\|applied\|would_apply\|rejected\|removed\|would_remove, org?, path?, reason?}` |
| `devforge doctor` | ✅ | Environment checks: Node version, git, active profile, repo, config validity, provider key presence |
| `devforge version` | ✅ | Version info |
| `fix`, `plan`, `build`, `learn`, `challenge`, `model`, `permissions`, `update` | 🗓 | Not registered until implemented (no placeholders) |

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
