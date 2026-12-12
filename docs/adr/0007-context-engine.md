# ADR-0007: Context engine — keyword ranking, secret-aware, budgeted

- Status: Accepted · Date: 2026-12-10

## Context
Answers must be project-specific without sending entire repositories or secrets to providers. Embedding search adds infra (vector store, embedding provider = another data egress) before we know it helps.

## Decision
Pipeline: discover (`git ls-files -co --exclude-standard`, fs-walk fallback) → filter (`.devforgeignore`, `context.exclude`, built-in sensitive patterns, size, binary) → rank (path/content keyword scoring, forced `--files`; DevForge's own files excluded — `DEVFORGE.md` is supplied separately in the system prompt as conventions, inside an untrusted-content wrapper) → budget (chars/4 token estimate, `max_files`, `max_tokens`) → redact (secret scanner) → package as `<file path=…>` blocks with line numbers inside one `<untrusted_repository_content>` wrapper. Excluded files and reasons are reported. `devforge context "<q>"` previews exactly what would be sent.

## Consequences
- Fully local, deterministic, testable (recall@k on fixtures).
- Keyword ranking misses semantic matches; symbol index and optional embeddings are backlog, adopted only with measured relevance gains.
- chars/4 estimate can be off by ±30%; budgets leave headroom.

## Alternatives
- Embeddings + pgvector from day one — rejected for slice (complexity, egress).
- Send whole repo when small — rejected (privacy default).
