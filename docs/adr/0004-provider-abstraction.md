# ADR-0004: Provider abstraction and credentials

- Status: Accepted · Date: 2026-12-10

## Context
The platform must not be coupled to one AI provider, must support local models, and must never silently send code to a different provider.

## Decision
Interface `AIProvider { id; capabilities; stream(request, signal): AsyncIterable<StreamEvent> }`. Implementations in slice:
- `anthropic` — official `@anthropic-ai/sdk`, streaming; default model `claude-opus-5-5`; key from `ANTHROPIC_API_KEY`.
- `openai-compatible` — `fetch` to `{baseUrl}/chat/completions` with SSE; covers OpenAI, Ollama, vLLM, gateways; key from `OPENAI_API_KEY` or `ai.api_key_env` (env var *name*).
- `mock` — deterministic, offline, labelled; for tests and demos.

**Update 2026-12-12 — named presets.** `openai`, `azure` (Azure AI Foundry / Azure OpenAI), `groq` and `gemini` are presets over the same OpenAI-compatible adapter (`providers/presets.ts`). A preset sets:
- the default endpoint (Azure has none: it's per resource, so `base_url` is required);
- the key variable (`OPENAI_API_KEY`, `AZURE_OPENAI_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY`);
- the auth header (Azure: `api-key`, others: `Authorization: Bearer`);
- the output-limit parameter (`max_completion_tokens` for OpenAI, Azure and Groq, because OpenAI reasoning models reject `max_tokens`; `max_tokens` for Gemini).

Hosted presets have no default model, because ids change faster than releases. `provider models` lists the ids the key can use. Hosted presets require an https endpoint.

Trade-off kept on purpose: a project config may still choose the provider. A repo could, for example, pick `groq` and so send code with your `GROQ_API_KEY` if you have it exported. Two controls apply: the destination is printed before every request, and `allowed_providers` in org policy can restrict providers. `provider set` and VS Code warn when a project config overrides the user's choice.

No automatic fallback (`fallback_enabled: false`, not implemented). Provider and model may be set in project config (teams share defaults), but `ai.base_url` and `ai.api_key_env` are honoured only from user-global config, env or flags and are ignored with a warning in project config — a malicious repository cannot redirect model traffic or choose which credential is sent. The destination actually used (including `ANTHROPIC_BASE_URL` overrides) is printed before every request. Keys only from environment variables; the config loader rejects secret-looking values.

## Consequences
- Adding a provider is one file. Capability flags enable graceful degradation (e.g. no structured output → JSON-in-text parsing with zod validation).
- Env-var keys are less convenient than a keychain; OS keychain is backlog.

## Alternatives
- Vercel AI SDK / LangChain — broad but heavy, abstracts away provider specifics we need (structured outputs, usage), adds supply-chain surface.
