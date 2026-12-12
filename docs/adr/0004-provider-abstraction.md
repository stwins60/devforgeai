# ADR-0004: Provider abstraction and credentials

- Status: Accepted · Date: 2026-12-10

## Context
The platform must not be coupled to one AI provider, must support local models, and must never silently send code to a different provider.

## Decision
Interface `AIProvider { id; capabilities; stream(request, signal): AsyncIterable<StreamEvent> }`. Implementations in slice:
- `anthropic` — official `@anthropic-ai/sdk`, streaming; default model `claude-opus-5-5`; key from `ANTHROPIC_API_KEY`.
- `openai-compatible` — `fetch` to `{baseUrl}/chat/completions` with SSE; covers OpenAI, Ollama, vLLM, gateways; key from `OPENAI_API_KEY` or `ai.api_key_env` (env var *name*).
- `mock` — deterministic, offline, labelled; for tests and demos.

No automatic fallback (`fallback_enabled: false`, not implemented). Provider and model may be set in project config (teams share defaults), but `ai.base_url` and `ai.api_key_env` are honoured only from user-global config, env or flags and are ignored with a warning in project config — a malicious repository cannot redirect model traffic or choose which credential is sent. The destination actually used (including `ANTHROPIC_BASE_URL` overrides) is printed before every request. Keys only from environment variables; the config loader rejects secret-looking values.

## Consequences
- Adding a provider is one file. Capability flags enable graceful degradation (e.g. no structured output → JSON-in-text parsing with zod validation).
- Env-var keys are less convenient than a keychain; OS keychain is backlog.

## Alternatives
- Vercel AI SDK / LangChain — broad but heavy, abstracts away provider specifics we need (structured outputs, usage), adds supply-chain surface.
