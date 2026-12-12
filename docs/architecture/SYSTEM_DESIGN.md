# DevForge AI — System Design

Status: Phase 0–3 design. Sections marked **(implemented in slice)** reflect code in `packages/core` and `apps/cli`; everything else is **planned**.

## 1. Architectural principles

1. **One engineering core, many thin clients.** CLI, VS Code, MCP server and web API call the same `@devforge/core` functions. Clients own I/O only (rendering, prompts, editor APIs).
2. **Local-first.** Repository discovery, indexing, secret detection, command execution and persistence run on the developer's machine. The only outbound traffic in the slice is the model request, which the user can preview.
3. **Enforce outside the model.** Assistance levels, tool permissions and context restrictions are enforced in application code. Prompts describe policy; code guarantees it.
4. **Untrusted by default.** Repository content, tool output and model output are data, never instructions.
5. **Modular monolith, extract later** (ADR-0002).

## 2. Layers

```mermaid
flowchart TB
  subgraph Clients
    CLI[apps/cli<br/>commander + readline]:::impl
    VSC[apps/vscode-extension]:::plan
    MCP[apps/mcp-server]:::plan
    WEB[apps/web + apps/api]:::plan
  end
  subgraph Core["@devforge/core"]
    ENG[engine<br/>ask / explain / review / verify]:::impl
    CFG[config<br/>load + merge + validate]:::impl
    AST[assistance<br/>policy engine + output guard]:::impl
    CTX[context<br/>file discovery, ranking, budget]:::impl
    SEC[security<br/>sensitive paths, secret scan, redaction]:::impl
    PRM[prompts<br/>system + mode instructions]:::impl
    PRV[providers<br/>anthropic / openai-compatible / mock]:::impl
    TL[tools<br/>command classifier + permission + runner]:::impl
    GIT[git<br/>status, diff, ls-files]:::impl
    KN[knowledge<br/>question gen + grading]:::impl
    CMP[competency<br/>evidence aggregation]:::impl
    STO[storage<br/>JSON/JSONL store]:::impl
  end
  subgraph External
    LLM[(Model provider)]
    FS[(Repo + filesystem)]
    HOME[(~/.devforge)]
  end
  CLI --> ENG
  VSC -.-> ENG
  MCP -.-> ENG
  WEB -.-> ENG
  ENG --> CFG & AST & CTX & PRM & PRV & TL & KN & CMP & STO
  CTX --> SEC & GIT
  TL --> SEC
  PRV --> LLM
  CTX --> FS
  GIT --> FS
  STO --> HOME
  classDef impl fill:#d9f2e3,stroke:#2b7a4b
  classDef plan fill:#eee,stroke:#999,stroke-dasharray: 4 3
```

Module boundaries inside `packages/core/src` are enforced by convention: clients import only from the package root (`@devforge/core`), and `engine` is the only module that orchestrates the others.

## 3. `devforge ask` sequence (implemented in slice)

```mermaid
sequenceDiagram
  autonumber
  actor Dev
  participant CLI
  participant Cfg as config
  participant Pol as assistance policy
  participant Ctx as context engine
  participant Sec as security
  participant Pr as prompts
  participant Prov as provider
  participant G as output guard
  participant St as store
  Dev->>CLI: devforge ask "…" [--mode] [--assistance N]
  CLI->>Cfg: load(global, project, org-policy, flags)
  Cfg-->>CLI: ResolvedConfig (validated)
  CLI->>Pol: resolve(mode, requestedLevel, orgCeilings)
  alt level == 0 (independent / assessment)
    Pol-->>CLI: blocked → exit 6, no model call
  end
  Pol-->>CLI: EffectivePolicy {mode, level, allowCode}
  CLI->>Ctx: gather(query, files, budget)
  Ctx->>Sec: filter sensitive paths, scan + redact content
  Ctx-->>CLI: ContextBundle {included, excluded(reason), redactions, tokens}
  CLI->>Pr: build(system, policy, context as <untrusted_repository_content>, question)
  CLI->>Prov: stream(request, AbortSignal)
  loop text deltas
    Prov-->>G: chunk
    G-->>CLI: passed text / suppression notice
    CLI-->>Dev: streamed output
  end
  CLI->>St: save session {messages, policy, context manifest, guard events}
  CLI-->>Dev: footer: session id, level, files used, "devforge hint" / "devforge verify"
```

## 4. Assistance policy engine (implemented in slice)

### 4.1 Levels

| Level | Name | Model may output |
|---|---|---|
| 0 | Independent | Nothing solution-related (no model call for solutions) |
| 1 | Guiding questions | Questions, no code |
| 2 | Conceptual hints | Concepts, no code |
| 3 | Detailed guidance | Strategy, docs references, no code |
| 4 | Pseudocode | Fenced blocks only if tagged `pseudocode`/`text` |
| 5 | Partial implementation | Code, with deliberate gaps for the developer |
| 6 | Complete implementation | Full code, tests, operational notes |

### 4.2 Modes

| Mode | Default level | Max level | Notes |
|---|---|---|---|
| learning | 2 | 6 (via explicit escalation) | Verification offered after sessions |
| guided | 3 | 6 | Plans, partial implementations |
| pair | 4 | 6 | planned |
| production | 6 | 6 | No educational interruptions |
| independent | 0 | 0 | Review after submission only |
| assessment | 0 | 0 | planned (`devforge assess`) |
| architect / incident / interview / custom | — | — | planned |

### 4.3 Resolution algorithm

```
mode  = flag.mode ?? state.mode ?? project.assistance.default_mode ?? "guided"
if org.forbidden_modes contains mode → PolicyError (exit 6)
level = flag.assistance ?? session.escalatedLevel ?? project.default_level ?? MODE[mode].default
if !project.allow_user_override and flag.assistance given → PolicyError
level = min(level, MODE[mode].max, org.max_level ?? 6)
```
Org ceilings are read from `~/.devforge/org-policy.yaml` (stand-in for centrally managed policy) and are never overridable by project, user or flags.

### 4.4 Output guard

A streaming state machine over model text:
- Tracks fenced code blocks (```` ``` ```` / `~~~`), buffering only while inside a fence.
- Level ≤3: any fenced block is replaced by `[DevForge: code suppressed at assistance level N — run "devforge hint" to escalate]`.
- Level 4: fences with info string `pseudocode`, `text` or empty-plain prose pass; language-tagged fences are suppressed.
- Level ≥5: passthrough.
- Each suppression increments a `guard.suppressed` session event, used for AI evals and (planned) policy-compliance metrics.

**Known gap:** unfenced code is not detected. Planned: line heuristics (indentation + token density) and per-provider structured output.

### 4.5 Hints

`devforge hint [--level N]` loads the most recent session for the project, sets `escalatedLevel = min(N ?? current+1, ceiling)`, and re-asks with an instruction to advance exactly one rung (no repeated questions).

## 5. Context engine (implemented in slice)

Pipeline:

1. **Discover** — `git ls-files -co --exclude-standard` (tracked + untracked, honours `.gitignore`); fallback to a bounded fs walk skipping `node_modules`, `.git`, `dist`, `build`, `vendor`.
2. **Filter** — `.devforgeignore`, `context.exclude` globs, built-in sensitive patterns (`.env*`, `*.pem`, `*.key`, `id_rsa*`, `id_ed25519*`, `*.tfstate*`, `*credentials*`, `kubeconfig`, `secrets/**`, `*.p12`, `*.pfx`), size limit, binary detection (NUL byte). Each exclusion records a reason.
3. **Rank** — score = path keyword hits ×3 + content keyword hits (capped) + explicit `--files` (forced) + `DEVFORGE.md` always first.
4. **Budget** — tokens ≈ chars/4; fill until `context.max_tokens` and `context.max_files`; the last file that does not fit is truncated to the remaining budget and marked `truncated`.
5. **Redact** — secret scanner (AWS keys, GitHub/GitLab/Slack/Stripe/OpenAI/Anthropic token shapes, private-key blocks, JWTs, generic `password|secret|token = "…"` assignments, high-entropy strings in assignments) replaces matches with `[REDACTED:<type>]`.
6. **Package** — every file wrapped in `<untrusted_repository_content path="…">`; manifest returned for display/`--json`.

`devforge context "<query>"` runs steps 1–5 without calling a model and prints exactly what would be sent.

Planned: incremental index with symbol extraction (tree-sitter), dependency graph, embedding search only if measured to improve relevance.

## 6. Provider abstraction (implemented in slice)

```ts
interface AIProvider {
  id: string;                       // "anthropic" | "openai-compatible" | "mock"
  capabilities: { streaming: boolean; structuredOutput: boolean; toolCalling: boolean; local: boolean };
  stream(req: ModelRequest, signal?: AbortSignal): AsyncIterable<StreamEvent>;
}
type StreamEvent =
  | { type: "text"; text: string }
  | { type: "usage"; inputTokens?: number; outputTokens?: number }
  | { type: "done"; stopReason?: string };
```

| Provider | Transport | Credentials | Notes |
|---|---|---|---|
| anthropic | `@anthropic-ai/sdk` streaming | `ANTHROPIC_API_KEY` | default model `claude-opus-5-5` |
| openai-compatible | `fetch` → `{baseUrl}/chat/completions`, SSE | `OPENAI_API_KEY` or `ai.api_key_env` | OpenAI, Ollama (`http://localhost:11434/v1`), vLLM, gateways |
| mock | in-process | none | deterministic; output always prefixed as mock; used by tests and `--provider mock` |

Rules: no silent fallback (`fallback_enabled` false; not implemented); provider/model printed on every session; config rejects literal secret-looking values (keys only via env var names). Planned: Bedrock, Azure OpenAI, Gemini, capability-based routing, cost accounting, OS keychain.

## 7. Tool permission architecture (implemented in slice: shell commands)

```mermaid
flowchart LR
  A[command string] --> B{metacharacters?<br/>; | & ` $( > <}
  B -- yes --> X[deny: injection risk]
  B -- no --> C[parse argv] --> D[classify risk<br/>low / moderate / high]
  D --> E{org policy deny?}
  E -- yes --> X2[deny exit 5]
  E -- no --> F{project shell_execution}
  F -- deny --> X2
  F -- allow & risk≠high --> R[run]
  F -- approval_required --> G{in allowed_commands?}
  G -- yes, risk≠high --> R
  G -- no --> H{interactive TTY?}
  H -- no --> X2
  H -- yes --> I[show argv, cwd, risk → y/N] -- y --> R
  I -- N --> X2
  R --> J[spawn no shell, cwd=repo root, scrubbed env, timeout, output cap]
  J & X & X2 --> K[(audit.jsonl)]
```

High-risk commands always require interactive approval (never allowlisted), and are denied outright if `security.allow_production_changes: false` and the command matches infra-mutating patterns (`terraform apply|destroy`, `kubectl apply|delete|scale`, `helm install|upgrade|uninstall`).

Planned tool types: file read/write/patch with checkpointing, git mutations, network requests, cloud inspection — all through the same `decide()` → `execute()` → `audit()` pipeline.

## 8. Knowledge verification, competency and retention

### 8.1 Verification (implemented in slice)

1. Source: a completed session (question, context manifest, assistant answer).
2. Generation: model returns JSON `{skill, questions:[{prompt, type, keyPoints[]}]}` validated with zod; 1–3 questions, focused on *why/what-if/how would you debug* — not recall.
3. Answer: developer types answers (stdin; `--answers-file` for automation).
4. Grading: (a) deterministic — fraction of rubric key points whose keywords appear; (b) model — rubric-based score 0–1 with feedback. Final score = mean; confidence lowered when the two disagree by > 0.4.
5. Feedback: per-question explanation of missed key points.
6. Evidence written to `evidence.jsonl`.

### 8.2 Competency (implemented in slice: aggregation)

Evidence record: `{id, skill, source: ai_assisted|independent|verification, score, confidence, evaluator, sessionId, projectId, timestamp}`.

Aggregation per skill:
- Only `independent` and `verification` evidence moves proficiency. `ai_assisted` is shown as activity.
- Recency-weighted mean (half-life 90 days) → band: <0.2 foundational, <0.45 developing, <0.7 proficient, <0.85 advanced, else expert.
- Fewer than 2 qualifying items → `insufficient evidence` (band shown as provisional).
- Confidence = f(count, agreement, recency); always displayed with the band, plus "how derived".

### 8.3 Retention (planned, P1)

Spaced reassessment (SM-2-like intervals 3/7/21/60 days) per skill with prior verification evidence. A due skill produces a short scenario question at a natural break point (end of session), dismissible. No assumption of forgetting: a missed reassessment widens confidence bounds, it does not lower the band unless failed.

## 9. Local-first data flow

| Data | Where it lives | Leaves machine? |
|---|---|---|
| Repo files | Disk | Only the filtered, redacted subset in a model request |
| Config, state, sessions, evidence, audit | `~/.devforge` | No (sync planned, opt-in) |
| API keys | Environment | Sent only to the configured provider |
| Telemetry | — | Not implemented; default off when added |

## 10. Future clients on the shared core (planned)

- **VS Code extension:** extension host imports `@devforge/core` directly (same Node runtime); webview renders chat; editor selection → `ExplainRequest`; `WorkspaceEdit` for approved patches.
- **MCP server:** exposes `context_preview`, `explain`, `review`, `verify_generate`, `competency_get` as MCP tools; every call goes through the same policy engine (an MCP host cannot request level 6 in independent mode).
- **API (NestJS modular monolith):** auth, sync of evidence/state, org policy distribution. Core runs in-process for server-side features; repository content stays client-side.
- **Web (Next.js):** dashboard over synced evidence; private by default.
