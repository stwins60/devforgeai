# DevForge AI — Roadmap

Each phase ends with explicit exit criteria. Do not start a phase whose predecessor's exit criteria are unmet unless a decision is recorded in an ADR. Current state: see [IMPLEMENTATION_STATUS](IMPLEMENTATION_STATUS.md).

| Phase | Goal | Key deliverables | Exit criteria |
|---|---|---|---|
| **0 — Discovery & architecture** | Shared understanding | PRD, MVP, system design, data model, threat model, CLI spec, ADR-0001..0008, roadmap, testing strategy | Docs reviewed; open questions listed in BACKLOG |
| **1 — Engineering foundation** | Buildable, testable repo | npm workspaces, TS strict config, lint/format, `node:test`, CI workflow (build, typecheck, test, audit) | `npm ci && npm run build && npm test` green in CI on Linux; macOS/Windows matrix planned |
| **2 — Shared AI core** | Reusable engine | config, providers (anthropic, openai, azure, groq, gemini, openai-compatible, mock), policy engine + output guard, context engine, security, tools, storage, prompts | Unit tests for each module; mock end-to-end; no secrets in logs |
| **3 — CLI vertical slice** | Prove differentiation | Commands in CLI_SPEC ✅ list | All 13 MVP acceptance criteria pass (mock automated + one manual run against a real provider) |
| **4 — VS Code extension** | Editor-native | Thin `sdk` facade; sidebar webview, explain selection, hint, review, mode status bar, diff preview, diagnostics → debug | Scenario 5 passes; zero business logic in extension; extension tests via `@vscode/test-electron` |
| **5 — Learning & competency** | Evidence that matters | Skill taxonomy, `assess`, `challenge`, retention scheduler, recommendations, agent patching with checkpoints | Scenarios 1, 6, 9 pass; assessment reproducibility study (same answers → score variance < 0.1) |
| **6 — Web platform** | Control plane | NestJS API, Postgres/Prisma, auth (OIDC), opt-in sync, dashboard, privacy settings, export/delete | Data export/delete verified; tenant isolation tests; no source code stored by default |
| **7 — Ecosystem** | Meet devs where they are | MCP server/client, GitHub app (PR review), CI mode, JetBrains/Neovim via LSP-like protocol, incident & architect modes, debugging simulator | MCP calls respect policy engine; CI mode deterministic exit codes; simulator runs in isolated sandbox |
| **8 — Production readiness** | Operate safely | Terraform (ECS Fargate, RDS, S3, KMS, Secrets Manager), OpenTelemetry, runbooks, release signing + SBOM, backups/DR, load tests | Pen test; DR drill; signed releases via npm provenance/brew/winget; SLOs defined |

Infrastructure is **not** provisioned without explicit authorisation and a cost estimate.

## Cost assumptions (indicative, for Phase 6+ planning)

| Item | Assumption | Monthly (USD) |
|---|---|---|
| ECS Fargate API (2 × 0.5 vCPU/1 GB) | always on | ~35 |
| RDS Postgres db.t4g.small, Multi-AZ off in dev | 20 GB | ~30 (dev) / ~120 (prod Multi-AZ) |
| ALB | 1 | ~20 |
| CloudWatch logs/metrics | 10 GB | ~10 |
| S3, KMS, Secrets Manager | small | ~10 |
| Model inference | BYOK in free tier → $0 to DevForge; managed tier priced per token pass-through + margin | variable |

Pre-revenue dev+staging ≈ $150–250/month; production baseline ≈ $250–400/month before model costs.
