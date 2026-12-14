# DevForge AI — Data Model

## 1. Local store (implemented in slice)

Root: `$DEVFORGE_HOME` (default `~/.devforge`), created with mode `0700`; files written `0600` via write-to-temp + rename.

The root is also the **default profile's** home. Named profiles (`devforge profile create work`) have the
same layout under `profiles/<name>/`. The active profile is `DEVFORGE_PROFILE` (per terminal, also set by
`--profile`), else the name in `active-profile`, else `default`. The locally installed `org-policy.yaml`
stays in the root and applies to every profile; the synced org policy, credentials, config and history
are per profile.

```
~/.devforge/
├── active-profile           # saved default profile for new terminals (`devforge profile use`)
├── org-policy.yaml          # optional, locked ceilings for every profile (or $DEVFORGE_ORG_POLICY)
├── profiles/
│   └── <name>/              # a named profile: same files as below, except org-policy.yaml
├── config.yaml              # user-global config of the default profile (no secrets)
├── credentials.json         # platform login (token in the OS keychain where available)
├── org-policy.synced.yaml   # org policy from the web platform (per profile: it belongs to an account)
├── state.json               # { modeByProject: {<projectId>: mode}, lastSessionByProject: {...} }
├── audit.jsonl              # append-only tool/permission decisions
└── projects/
    └── <projectId>/         # sha256(realpath(repoRoot)).slice(0,16)
        ├── project.json     # { id, root, name, createdAt }
        ├── evidence.jsonl   # append-only competency evidence
        └── sessions/
            └── <sessionId>.json
```

Project-level, version-controlled: `.devforge/config.yaml`, `.devforgeignore`, `DEVFORGE.md`.

### Session (`sessions/<id>.json`)

```jsonc
{
  "id": "ses_20261210_ab12cd",
  "projectId": "3f9a…",
  "kind": "ask" | "chat" | "explain" | "review" | "verify",   // hints continue the session they escalate
  "title": "first 80 chars of the request",
  "promptVersion": "mentor-2026.12.1",
  "createdAt": "ISO-8601", "updatedAt": "ISO-8601",
  "provider": "anthropic", "model": "claude-opus-5-5",
  "policy": { "mode": "learning", "level": 2, "maxLevel": 6, "reasons": ["learning mode default level 2"] },
  "source": { "type": "retrieval" } | { "type": "file", "path": "src/a.ts", "lines": {"start":1,"end":40} } | { "type": "diff", "target": {"kind":"staged"} },
  // `source` lets `hint` re-read the same material from the working tree; file contents are never stored.
  "messages": [{ "role": "user"|"assistant", "content": "…", "at": "ISO" }],
  // user turns store the developer's request only (not retrieved repository content);
  // assistant turns store the answer exactly as shown after the output guard.
  "context": { "included": [{ "path": "…", "tokens": 120, "redactions": 0 }],
               "excluded": [{ "path": ".env", "reason": "sensitive" }] },
  "events": [{ "type": "guard.withheld"|"hint.escalated"|"level.changed"|"policy.blocked"|"command.run"|"verification.graded", "at": "ISO", "data": {} }],
  "usage": { "inputTokens": 0, "outputTokens": 0 },
  "skills": ["terraform"]
}
```

### Evidence (`evidence.jsonl`, one JSON object per line)

```jsonc
{ "id": "ev_…", "projectId": "…", "sessionId": "…", "skill": "terraform",
  "source": "ai_assisted"|"independent"|"verification",
  "score": 0.72 | null,   // null = no quality signal (ai_assisted activity, or a skipped verification answer)
  "confidence": 0.65, "evaluator": "model+rubric"|"deterministic"|"none",
  "details": { "questions": 2, "keyPointsHit": 5, "keyPointsTotal": 7 },
  "timestamp": "ISO-8601" }
```

### Audit (`audit.jsonl`)

```jsonc
{ "at": "ISO", "projectId": "…", "tool": "shell", "argv": ["npm","test"], "risk": "moderate",
  "decision": "allow"|"deny", "reason": "allowlist"|"interactive"|"non-interactive"|"metachar"|…,
  "exitCode": 0, "durationMs": 1234 }
```

Command output is **not** stored in the audit log (it may contain secrets); only exit code/duration.

### Retention and deletion

- `devforge session delete <id>` removes a session file.
- Deleting `~/.devforge/projects/<id>` removes all local data for a project.
- Planned: `devforge data export|purge`, configurable max session age.

## 2. Target cloud schema (planned, Phase 6+)

PostgreSQL with Prisma. Every tenant-scoped table carries `organization_id` (nullable for personal) and is protected by row-level security. Source code is not stored; session sync is opt-in and stores metadata + messages only if the user enables transcript sync.

```mermaid
erDiagram
  USER ||--o{ ORG_MEMBER : has
  ORGANIZATION ||--o{ ORG_MEMBER : has
  ORG_MEMBER }o--|| ROLE : assigned
  ORGANIZATION ||--o{ ASSISTANCE_POLICY : defines
  USER ||--o{ DEVICE : registers
  USER ||--o{ AUTH_SESSION : opens
  USER ||--o{ PROJECT : owns
  ORGANIZATION ||--o{ PROJECT : owns
  PROJECT ||--o{ REPOSITORY_CONNECTION : links
  PROJECT ||--o{ AI_SESSION : contains
  AI_SESSION ||--o{ MESSAGE : contains
  AI_SESSION ||--o{ ASSISTANCE_EVENT : logs
  AI_SESSION ||--o{ TOOL_EXECUTION_EVENT : logs
  TOOL_EXECUTION_EVENT ||--o| APPROVAL_EVENT : requires
  SKILL_CATEGORY ||--o{ SKILL : groups
  USER ||--o{ COMPETENCY_PROFILE : has
  COMPETENCY_PROFILE }o--|| SKILL : for
  COMPETENCY_PROFILE ||--o{ COMPETENCY_EVIDENCE : supported_by
  AI_SESSION ||--o{ COMPETENCY_EVIDENCE : produces
  ASSESSMENT ||--o{ ASSESSMENT_QUESTION : has
  ASSESSMENT_QUESTION }o--|| EVALUATION_RUBRIC : graded_by
  USER ||--o{ ASSESSMENT_ATTEMPT : makes
  ASSESSMENT_ATTEMPT ||--o{ ASSESSMENT_RESPONSE : contains
  ASSESSMENT_ATTEMPT ||--o{ COMPETENCY_EVIDENCE : produces
  USER ||--o{ RETENTION_SCHEDULE : has
  RETENTION_SCHEDULE }o--|| SKILL : for
  USER ||--o{ LEARNING_RECOMMENDATION : receives
  ORGANIZATION ||--o{ AUDIT_LOG : records
  USER ||--o{ SHARING_GRANT : grants
```

### Key tables (abridged)

| Table | Key columns | Constraints / indexes |
|---|---|---|
| `users` | id uuid, email citext, created_at | unique(email) |
| `organizations` | id, name, slug, data_region | unique(slug) |
| `org_members` | org_id, user_id, role_id | pk(org_id,user_id) |
| `assistance_policies` | id, org_id, max_level smallint, forbidden_modes text[], version | check(max_level between 0 and 6) |
| `projects` | id, owner_user_id, org_id, name, local_project_hash | unique(owner_user_id, local_project_hash) |
| `ai_sessions` | id, project_id, user_id, kind, mode, level, provider, model, started_at | idx(user_id, started_at desc) |
| `messages` | id, session_id, role, content (nullable if transcript sync off), created_at | idx(session_id) |
| `tool_execution_events` | id, session_id, tool, argv jsonb, risk, decision, reason, exit_code | idx(session_id) |
| `skills` | id, slug, category_id, parent_id | unique(slug) |
| `competency_evidence` | id, user_id, skill_id, source enum, score numeric(4,3), confidence numeric(4,3), evaluator, session_id, attempt_id, observed_at | idx(user_id, skill_id, observed_at desc) |
| `competency_profiles` | user_id, skill_id, band enum, confidence, evidence_count, last_demonstrated_at, derivation jsonb | pk(user_id, skill_id) |
| `retention_schedules` | user_id, skill_id, next_due_at, interval_days, ease | pk(user_id, skill_id) |
| `sharing_grants` | user_id, grantee_org_id, scope enum, expires_at | competency visible to org only via grant |
| `audit_logs` | id, org_id, actor_id, action, target, at, metadata jsonb | append-only (no UPDATE/DELETE grants) |

Lifecycle: soft-delete is not used for personal data — deletion is hard delete with cascade, plus an export endpoint (JSON) before deletion. Retention windows configurable per org.
