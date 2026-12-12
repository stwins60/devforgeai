# ADR-0006: Command execution and permission model

- Status: Accepted · Date: 2026-12-10

## Context
The slice must run "approved validation commands" (tests, lint, validate). AI-suggested or repo-configured commands are untrusted; automation must never hang on a prompt.

## Decision
- Parse commands into argv; **no shell**. Reject shell metacharacters (`; | & \` $( ) > <`, newlines).
- Classify risk by rules: low (read-only git, ls, cat), moderate (test/build/lint/install/validate), high (rm, git push/reset/rebase/clean, terraform apply/destroy, kubectl apply/delete, helm install, chmod/chown, sudo, curl/wget piping, dd, mkfs).
- Decision chain: org deny → project `permissions.shell_execution` (`deny|approval_required|allow`) → `permissions.allowed_commands` allowlist (prefix match on argv; high-risk never allowlistable) → interactive approval (TTY only). Non-interactive with no pre-approval = **deny (exit 5)**. No `--yes` flag.
- `security.allow_production_changes: false` denies infra-mutating commands regardless.
- Execution: `cwd` = repo root, env scrubbed of `*_KEY|*_TOKEN|*_SECRET|*_PASSWORD` and AWS credential vars, timeout (default 300 s), output cap (first 1 MB retained, truncation flagged).
- Every decision appended to `audit.jsonl` (no command output stored).

## Consequences
- Pipes/redirects in validation commands are unsupported — users wrap them in a script and allowlist the script.
- Approved `npm test` still runs arbitrary package scripts — equivalent to the user running it; shown clearly.

## Alternatives
- `shell: true` with escaping — rejected (injection surface).
- Container sandbox for local commands — planned for untrusted challenge code, overkill for the user's own tests.
