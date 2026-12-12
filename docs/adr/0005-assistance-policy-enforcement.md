# ADR-0005: Assistance policy enforced in code

- Status: Accepted · Date: 2026-12-10

## Context
Learning-oriented behaviour implemented only via system prompts is unreliable; models frequently emit full solutions anyway. Independent/assessment modes must guarantee no solution generation by DevForge.

## Decision
- Levels 0–6. Each mode defines `{defaultLevel, maxLevel}`; `independent` and `assessment` have `maxLevel = 0` and the engine makes **no model call** for solution requests.
- Effective level = min(requested/escalated/default, mode max, org max). Org policy can also forbid modes; project/user/flags cannot loosen org policy.
- Output guard: streaming filter over model text. Level ≤3 suppresses all fenced code; level 4 allows only `pseudocode`/`text` fences; 5–6 passthrough. Suppressions are shown inline and recorded as session events.
- `devforge hint` escalates the last session by one level (capped).
- Prompts still describe the level (defence in depth, better UX).

## Consequences
- Deterministic, testable enforcement for the main leak path (fenced code).
- Unfenced code can slip through; documented limitation with an eval metric and a backlog item.
- Some legitimate snippets (e.g. a CLI command) are suppressed at low levels; user escalates.

## Alternatives
- Prompt-only — rejected (unenforceable).
- Separate model per level — expensive, still unenforced.
- Structured output with `{explanation, code}` fields and dropping `code` — attractive; planned where providers support it.
