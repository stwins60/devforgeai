# ADR-0008: Knowledge verification and evidence-based competency

- Status: Accepted · Date: 2026-12-10

## Context
Competency must be evidence-based, uncertainty-aware, and must not equate AI usage with incompetence. Pure model grading is inconsistent.

## Decision
- `devforge verify [--session id]` generates 1–3 contextual questions from a completed ask/explain/review session. Model returns JSON validated with zod: `{skill, questions:[{prompt, type, keyPoints[]}]}`; `mock` returns deterministic questions.
- Grading = mean of (a) deterministic key-point coverage and (b) model rubric score; confidence reduced when they disagree.
- Evidence record: `{skill, source: ai_assisted|independent|verification, score, confidence, evaluator:'model+rubric', sessionId, timestamp}`.
- `devforge skills` aggregates per skill: only `independent` and `verification` evidence affects proficiency (`not_assessed/foundational/developing/proficient/advanced/expert`), recency-weighted; fewer than 2 qualifying items → "insufficient evidence". `ai_assisted` completions are listed as activity and never raise or lower proficiency on their own. Derivation is shown.

## Consequences
- Transparent, explainable estimates; no fabricated scores.
- Low evidence volume early → most skills "insufficient evidence" (honest).
- Executable checks (tests, validators) will join grading in `assess` (Phase 5).

## Alternatives
- Single developer score — rejected by product principles.
- Pure deterministic keyword grading — too brittle alone.
- Pure LLM judge — too inconsistent alone.
