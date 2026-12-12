# DevForge AI — Product Requirements Document

> **Build faster. Learn continuously. Stay an engineer.**
> Status: Draft v0.1 (Phase 0). Owner: Product. Last updated: 2026-12-10.

## 1. Problem

AI coding tools have made generating code cheap. They have not made *understanding* code cheap. Teams report the same failure modes:

- Developers ship code they cannot explain, modify, or debug.
- Troubleshooting skill erodes because the AI is always the first (and only) responder.
- Security and architectural judgement are delegated to a model that does not own the outcome.
- Learning a new technology "on the job" produces working output but little retained knowledge.

Existing products sit at two poles: **assistants** (Copilot-style, optimise for output) and **courses** (LMS-style, detached from real work). Neither measures or protects engineering competency *during* real engineering work.

## 2. Vision and positioning

DevForge AI is a **developer intelligence, competency and AI-assisted engineering platform** that lives in the terminal, editor and repository. It optimises two outcomes equally:

1. Engineering productivity.
2. Long-term developer competency.

**Differentiation**

| Capability | Conventional AI assistant | Learning platform | DevForge |
|---|---|---|---|
| Works in your repo, on your task | Yes | No | Yes |
| Assistance level enforced in code (0–6) | No | n/a | Yes |
| Mode-aware (learning / production / incident) | No | No | Yes |
| Knowledge verification tied to the work just done | No | Generic quizzes | Yes |
| Evidence-based, uncertainty-aware competency profile | No | Completion-based | Yes |
| Local-first, secret-aware context | Varies | n/a | Yes |
| Treats heavy AI use as *not* evidence of weakness | n/a | n/a | Yes |

**Non-goals:** a chatbot, a code generator, an LMS, an online IDE, an employee-monitoring tool.

## 3. Personas

| Persona | Context | Primary need | Default mode |
|---|---|---|---|
| **Amara — junior backend engineer** (1 yr) | Ships features in a Node/Postgres service with heavy AI use | Understand what she ships; grow debugging skill | Guided |
| **Tomás — senior platform engineer** (9 yrs) | Terraform/K8s, on-call | Fast, correct answers; zero lecturing; safe command execution | Production |
| **Priya — career switcher / bootcamp grad** | Learning Python + AWS on personal projects | Learn by building real things, not tutorials | Learning |
| **Kenji — staff engineer / architect** | Design reviews, ADRs | Challenge assumptions, explore trade-offs | Architect (planned) |
| **Dana — SRE on incident** | 2 a.m. CrashLoopBackOff | Evidence-based triage, no educational delays | Incident (planned) |
| **Lena — engineering manager / educator** | Team of 12 or a university cohort | Privacy-preserving view of growth; standard policies | Org policy (planned) |

## 4. Key user journeys

**J1 — Learn while building (Priya).** `devforge init` → `devforge mode learning` → `devforge ask "help me add a VPC with public/private subnets"` → receives guiding questions and concepts, *no code* (level 1–2, enforced by the output guard) → writes code → `devforge hint` escalates one level when stuck → `devforge review` → `devforge test` (approved `terraform validate`) → `devforge verify` answers 2 contextual questions → evidence recorded → `devforge skills` shows "terraform: developing (low confidence)".

**J2 — Ship a feature (Tomás).** `devforge mode production` → `devforge ask "add rate limiting to auth API"` → complete implementation with explanation of significant decisions and risks; no quizzes. Verification is optional and only offered.

**J3 — Understand inherited code (Amara).** `devforge explain src/auth/session.ts` → project-specific explanation with risks; secrets in neighbouring files are excluded and the user is told so.

**J4 — Pre-commit review.** `devforge review --staged` → findings by severity/confidence with file references; in learning mode, guidance instead of fixes.

**J5 — Independent practice.** `devforge mode independent` → `ask` refuses to generate solutions (no model call for solution content); developer solves, then requests review.

**J6 — Privacy check.** Repo contains `.env`, `*.tfstate`, `id_rsa`. `devforge context "database config"` shows exactly which files would be sent and which were excluded and why.

## 5. Functional requirements

Priority: **P0** = vertical slice, **P1** = MVP completion, **P2** = expansion. Status per [IMPLEMENTATION_STATUS](../development/IMPLEMENTATION_STATUS.md).

| ID | Requirement | Priority |
|---|---|---|
| FR-1 | CLI runs locally on Linux/macOS/Windows/WSL with Node ≥18.18 | P0 |
| FR-2 | `init` creates `.devforge/config.yaml`, `.devforgeignore`, `DEVFORGE.md` without overwriting existing files | P0 |
| FR-3 | Provider-agnostic AI layer (Anthropic, OpenAI-compatible incl. Ollama, mock); keys only from environment | P0 |
| FR-4 | Assistance modes and levels 0–6, enforced by policy engine + output guard, overridable by user within org ceilings | P0 |
| FR-5 | Repository context retrieval with ignore rules, sensitive-file exclusion, secret redaction, token budget | P0 |
| FR-6 | Streaming responses; plain-text fallback; `--json` machine output | P0 |
| FR-7 | Progressive hints escalating the level of the last session | P0 |
| FR-8 | Explain a file; review working/staged/branch diffs | P0 |
| FR-9 | Execute a validation command under the permission engine with audit trail | P0 |
| FR-10 | Contextual knowledge verification with rubric evaluation | P0 |
| FR-11 | Local sessions and competency evidence; `history`, `session`, `skills` | P0 |
| FR-12 | Skill taxonomy, independent assessments (`assess`, `challenge`), retention scheduling | P1 |
| FR-13 | VS Code extension on the same core (sidebar, explain selection, hints, review, diff previews) | P1 |
| FR-14 | Agentic patch generation with checkpoints and approval | P1 |
| FR-15 | Web control plane (auth, dashboard, sync, privacy settings) | P1 |
| FR-16 | Architect, incident, interview and custom modes | P1/P2 |
| FR-17 | MCP server/client, GitHub integration, CI mode | P2 |
| FR-18 | Organisations, SSO, audit export, enterprise private mode | P2 |

## 6. Non-functional requirements

| Area | Requirement |
|---|---|
| Security | Permissions enforced outside the model; no shell interpolation; secrets never in config or logs; untrusted-content delimiting |
| Privacy | Local-first; nothing leaves the machine except the model request the user can preview; telemetry off by default; competency data private by default |
| Performance | CLI cold start < 500 ms (excl. model); context assembly < 2 s on 10k-file repo; first streamed token latency dominated by provider |
| Reliability | Deterministic exit codes; non-interactive runs never hang; graceful degradation with no provider configured (mock/explicit error) |
| Portability | No native dependencies in the slice; Node ≥18.18 (20/22 LTS recommended) |
| Accessibility | Plain-text output works without TTY/colour (`NO_COLOR`, non-TTY detection) |
| Maintainability | TypeScript strict; shared core consumed by all interfaces; ADRs for significant decisions |
| Honesty | Never fabricate command output, test results or competency; uncertainty is shown, not hidden |

## 7. Success metrics

**Primary (outcome)** — measured with baseline and follow-up assessments, opt-in:
- Change in independent assessment scores per skill over 30/90 days.
- Ability to explain/modify AI-generated code (verification pass rate on own sessions).
- Reduction in repeated misconceptions (same rubric key point missed ≥2 times).
- Retention: reassessment pass rate on skills demonstrated ≥30 days earlier.
- Productivity: self-reported and task-completion time in production mode not worse than baseline assistant.

**Secondary (adoption)** — weekly active CLI users, sessions per user, `verify` opt-in rate, mode distribution, hint escalation rate.

**Explicitly not optimised:** lines generated, prompt count, time in product, accepted suggestions, reduced AI usage, single "developer score".

## 8. Risks and open questions

- Model-graded evaluation can be inconsistent → combine with deterministic key-point checks and, later, executable checks; record evaluator and confidence.
- Learning mode may feel obstructive → hint escalation always available; level change is one command.
- Output guard heuristics (fenced-code detection) can be bypassed by unfenced code → documented limitation; P1 adds line-level code heuristics.
- Pricing/tiers deliberately undecided until P1 value is validated.
