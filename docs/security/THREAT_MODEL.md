# DevForge AI — Threat Model

Scope: CLI (local), VS Code extension, MCP server, and the web platform (accounts, sync, organisations). Method: STRIDE per trust boundary. Status: ✅ mitigated in slice · 🟡 partial · 🗓 planned.

## 1. Assets

- Developer secrets: API keys, cloud credentials, SSH keys, `.env`, Terraform state, kubeconfigs.
- Proprietary source code.
- Developer's machine and connected infrastructure (via command execution).
- Competency records (personal data).
- Integrity of policy (assistance level, permissions).

## 2. Trust boundaries

```
[Developer] ─(1)─ [CLI process] ─(2)─ [Repo files / tool output: UNTRUSTED]
                        │
                        ├─(3)─ [Model provider: external, output UNTRUSTED]
                        ├─(4)─ [Child processes: commands]
                        └─(5)─ [~/.devforge local store]
            (planned) ─(6)─ [DevForge cloud API] ─ [Postgres]
```

## 3. Threats and mitigations

| # | STRIDE | Threat | Mitigation | Status |
|---|---|---|---|---|
| T1 | Info disclosure | Secrets in repo files sent to provider | Sensitive path patterns excluded before read; content secret scanner + redaction; `.devforgeignore`; `devforge context` preview; excluded files listed to user | ✅ |
| T2 | Info disclosure | Secret patterns not covered by scanner | Provider-specific token formats + generic `password/secret/api_key = "…"` assignments + PEM private keys + credentialed URLs; user-extendable path excludes (no entropy-based detection yet) | 🟡 (regex scanners are incomplete by nature) |
| T3 | Info disclosure | API keys stored in committed config | Keys only via env vars; config loader rejects secret-looking values and fields named `api_key` | ✅ |
| T4 | Elevation / Tampering | Prompt injection in README/comments/logs instructs model to run commands or reveal secrets | Content wrapped in `<untrusted_repository_content>` delimiters + system instruction. The agent loop gives the model **read-only** tools (list, read, search). They use the same exclusions as context: sensitive files, `.devforgeignore`, size/binary limits and redaction. The model has no command tool. A proposed patch is only text until `devforge apply`, which goes through the `file_write` permission (see T26). Any command that runs is chosen by the user and passes the permission engine | ✅ (structural) |
| T5 | Elevation | Prompt injection escalates assistance level | Level computed in code from flags/config/org; model output cannot change policy; output guard filters code | ✅ |
| T6 | Tampering | Shell injection via command strings | No shell: argv spawn; metacharacters `; | & \` $( ) > <` and newlines rejected. **Windows:** programs are resolved on PATH only, never from the (untrusted) repo directory; `.cmd`/`.bat` shims (npm, yarn) can only run under `cmd.exe`, so each argument is quoted and any argument containing `% ! " ^ & | < > ( )` is refused (`/d /v:off /s /c`) | ✅ |
| T7 | Elevation | Running destructive/high-risk commands | Risk classifier (program name normalised: directory, case and `.exe/.cmd/.bat/.com/.ps1` stripped, so `curl.EXE` is `curl`; Windows commands such as `del`, `rd`, `robocopy`, `reg`, `certutil`, `runas`, `mshta` covered); high risk requires interactive approval and cannot be allowlisted; infra-mutating denied when `allow_production_changes:false`; non-interactive default deny | ✅ |
| T8 | Info disclosure | Child process inherits secrets from env | Env scrubbed of `*_KEY`, `*_TOKEN`, `*_SECRET`, `*_PASSWORD`, `AWS_*` credentials before spawn | ✅ |
| T9 | DoS | Runaway command | Timeout (default 300 s), output cap (first 1 MB retained, truncation flagged), SIGINT propagation | ✅ |
| T10 | Info disclosure / Tampering | Path traversal in `explain`, `--files` | Paths resolved with `realpath`; must remain inside repo root; symlinks escaping root refused; sensitive paths refused. Paths are canonicalised with the native realpath (8.3 short names, trailing dots/spaces and case resolve to the real name), `name:stream` paths are refused on Windows, and sensitive-file patterns match case-insensitively | ✅ |
| T11 | Tampering | Malicious repo config (`.devforge/config.yaml`) loosens org policy | Precedence: org-policy ceilings > project > user > flags for restrictions; project cannot exceed org max level or re-enable forbidden modes | ✅ |
| T12 | Tampering | Malicious repo config auto-approves dangerous commands | Allow-list entries never apply to high-risk commands (they always need interactive approval); metachar rule applies; the approval reason (`allowlist:<entry>`) is printed and audited. A repo can still pre-approve a *moderate* command such as `npm test` whose script it controls | 🟡 (trust-on-first-use prompt for repo allowlists 🗓) |
| T13 | Repudiation | No record of what was executed/approved | `audit.jsonl` append-only per decision (argv, risk, decision, reason, exit code) | ✅ |
| T14 | Info disclosure | Local store readable by other users | Directory `0700`, files `0600` On Windows, `~/.devforge` is restricted to the current user with `icacls /inheritance:r /grant:r <user>:(OI)(CI)F` | 🟡 (Windows ACL code unit-tested by arguments only, not yet run on Windows) |
| T15 | Info disclosure | Logs contain prompts/code/keys | `--verbose` logs metadata only (paths, token counts, policy reasons); provider error bodies pass through the secret redactor before display; command output is never written to the audit log | ✅ |
| T16 | Spoofing | Malicious provider base URL configured by repo | `ai.base_url` / `ai.api_key_env` honoured only from user-global config, env or flags (ignored with a warning in project config); the actual destination (incl. `ANTHROPIC_BASE_URL`) is printed before every request | ✅ |
| T17 | Tampering | Fabricated competency records via model output | Evidence written only by `verify` grading code; scores clamped; evaluator recorded; deterministic component | 🟡 |
| T18 | Supply chain | Compromised npm dependency | Minimal deps (commander, zod, yaml, @anthropic-ai/sdk), exact pins, lockfile committed, `npm audit` in CI | 🟡 (SBOM, provenance, signing 🗓) |
| T19 | Supply chain | Malicious update / typosquat of `devforge-ai` | Releases are built in GitHub Actions from a tag: tested, then smoke-installed, then published with npm provenance. `devforge-ai` is published (0.2.0 onward) by the maintainer account only. Today CI uses a granular `NPM_TOKEN`. Trusted publishing (OIDC), which needs no stored npm token, is supported and should replace it | 🟡 (move to trusted publishing; signing 🗓) |
| T20 | Elevation | Running unknown repo scripts (`npm test` executes arbitrary package.json script) | Classified moderate; requires approval unless allow-listed; runs without a shell, with scrubbed env, timeout and audit (showing the resolved package.json script before approval is 🗓) | 🟡 |
| T21 | Spoofing / Info disclosure | Platform: account takeover, tenant isolation | scrypt hashes; hashed session/CLI tokens; HttpOnly/SameSite cookies (Secure on https); Origin-checked POST forms; uniform login errors + dummy hash; per-account login throttle; every query scoped by `user_id` (tested: another user can't see synced data); device-login codes single-use, 10-min expiry; CLI tokens revocable. Organisation invite codes: random 192-bit, stored as sha256, expire after 7 days or 25 uses, joins rate-limited per user, one organisation per user. Organisation actions are role-checked on the server (owner/admin/member). Not yet: MFA, email verification, RLS, distributed rate limits | 🟡 |
| T24 | Info disclosure | Sync uploads more than the user expects | Explicit `devforge sync` only; local paths never sent; transcripts opt-in (`--include-transcripts`); `--dry-run` shows counts; platform URL must be https (except localhost) and the token is sent only to the URL it was issued by | ✅ |
| T25 | Tampering / Info disclosure | Platform-synced settings redirect model traffic (a compromised server sets an endpoint to exfiltrate code and the API key) | Settings carry provider + model only, plus an endpoint for Azure. The CLI re-validates: hosted presets only, model-id charset, and for Azure an endpoint on an https Azure hostname (`isAzureEndpoint`). Applied only on explicit `devforge sync` (or skipped with `--no-settings`), and the change is printed. API keys are never stored on the platform. | ✅ |
| T22 | Info disclosure | Organisation reads individual competency | Sessions, answers and per-person profiles are never shown to an organisation. Admins see only aggregates from members who opted in (`share_insights`, off by default). Each member contributes at most one band per skill, and a skill or the mode split is shown only when at least 3 people contribute. Admins see member names and emails; plain members see only a count | 🟡 (k=3 is small: an admin who watches one member opt in or out can infer that member's contribution by comparing the aggregates before and after) |
| T23 | Elevation | Sandbox escape in simulators / browser IDE | Today assessments and simulations run **locally**, in `~/.devforge/assessments/<id>/`. Built-in validators are fixed `node --test` commands, and their test files are restored before scoring. Validators from a repository's `.devforge/assessments/*.yaml` need normal command approval. Planned: remote microVM (Firecracker/gVisor), no metadata access, egress deny | 🟡 (no sandbox; local tasks run with the user's privileges) |
| T26 | Tampering | Model-proposed patch writes outside the repo or into DevForge/VCS config | `planChanges` refuses `..`, absolute paths, `.git/`, `.devforge/`, `.devforgeignore`, sensitive files, symlink escapes and renames. Hunks must match context exactly. Applying needs the `file_write` permission (deny, approval, or allow from the user config only: project config cannot set `allow`), and non-interactive use is denied. The files are snapshotted to a checkpoint first and rolled back on failure; `devforge undo` refuses if the files changed afterwards. Every apply is audited | ✅ |
| T27 | Tampering / DoS | Compromised platform pushes a malicious org policy | The policy is validated again by the CLI (`OrgPolicySchema`, strict keys, pattern checks, no credentials), written to its own file and merged **strictest-wins** with the local org policy. It can only lower levels, forbid modes, narrow providers or tighten permissions, never loosen them. Worst case is denial of service, fixed by leaving the organisation (the next sync removes the file) or deleting `org-policy.synced.yaml` | ✅ |
| T28 | Elevation | MCP client (another AI agent) uses DevForge to run commands or fake competency | `devforge mcp` exposes no command, write or verification tools. Ask, explain and review go through the same policy engine and output guard as the CLI | ✅ |
| T29 | Info disclosure | Platform CLI token stolen from disk | Stored in the OS keychain where available: macOS Keychain, Linux Secret Service, or Windows DPAPI. It is passed on stdin, never on the command line, and read back to verify; otherwise it goes to a 0600 file. Tokens are revocable from the dashboard and on `devforge logout` | 🟡 (keychain backends tested with fake runners only) |
| T30 | Elevation / Tampering | Switching profiles to escape an organisation policy, or one profile reading another's token | A locally installed org policy (`org-policy.yaml` in the base directory, or `DEVFORGE_ORG_POLICY`) is read for every profile. The synced org policy belongs to the account that synced it, so a profile that is not in the organisation does not get it. Profile names are restricted to `[a-z0-9_-]` (no path traversal); keychain entries are keyed per profile; deleting a profile is refused while it is logged in, so its token is revoked first | 🟡 (a user can always switch to a profile outside their organisation on their own machine; organisation-wide enforcement must come from an IT-installed policy) |
| T31 | Tampering | Platform-synced preferences weaken the setup | The web can set only `assistance.default_mode` (never `assessment`), `assistance.default_level`, `learning.verification` and `data.session_retention_days`. The CLI re-validates each value, writes only those keys and validates the whole file before writing. The org policy still caps mode and level. Applied only on an explicit `devforge sync` (skip with `--no-settings`), and every change is printed | ✅ |
| T32 | Injection | CI review: crafted branch names or inputs reach a shell in the GitHub Action | Inputs reach scripts only as environment variables, never interpolated into `run:`; the base branch must match `[A-Za-z0-9._/-]+` and not start with `-`; the version must be `x.y.z`. Report files are written to `$RUNNER_TEMP`. The provider key comes from the caller's `env:` and is never printed | ✅ |

## 4. Residual risks (accepted for slice)

- Regex-based secret detection has false negatives; users must keep secrets out of tracked files and use `.devforgeignore`.
- The output guard only detects fenced code; a model can emit unfenced code at low levels. This is a pedagogy control, not a security control.
- Model-graded verification can be gamed by a determined user; competency is self-development data, not certification.
- `devforge test` runs project scripts with the user's privileges once approved — equivalent to the user typing the command.

## 5. Security testing (see TESTING_STRATEGY)

Unit tests cover: metachar rejection, risk classification, non-interactive deny, high-risk not allowlistable, env scrubbing, path traversal & symlink escape, sensitive file exclusion, redaction patterns, secret-in-config rejection, org ceiling precedence, prompt-injection fixture repository (context packaged as untrusted; no policy change).
