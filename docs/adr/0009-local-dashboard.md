# ADR-0009: Local web dashboard instead of a Next.js control plane (for now)

Status: Accepted — 2026-12-10

## Context
The spec's web control plane (§31) targets Next.js + React + Tailwind + shadcn/ui, backed by a cloud API with authentication, organisations and sync. Today:
- All DevForge data is local (`~/.devforge`, ADR-0003); there is no API, auth or sync yet (Phase 6).
- The development host runs Node 18; current Next.js releases require Node ≥ 20.
- The developer still needs a visual view of competency, sessions, usage and command decisions now.

## Decision
Ship `@devforge/web`, a small local dashboard started with `devforge dashboard`:
- `node:http` server, **zero new runtime dependencies**; static UI in plain JS/CSS (no framework, no CDN, no build step).
- Binds **127.0.0.1 only**; a random 32-byte token (passed in the URL *fragment*, never a query string) is required as a Bearer header on every `/api` call; `Host` header must be the loopback listener (DNS-rebinding defence).
- Strict CSP (`default-src 'self'`, no inline script/style), `nosniff`, `no-store`, `frame-ancestors 'none'`, no CORS.
- Read-only over the local store except `DELETE` of a session. Static files come from a fixed allow-list (no filesystem path derived from the URL). All data rendered via `textContent`/DOM nodes.
- Views: Overview, Competency (with confidence + derivation; "insufficient evidence" explicit), Sessions (filters, detail with policy reasons, context sent/withheld, transcript, events, delete), AI usage (descriptive distributions; no dependency score), Activity (audit decisions).

### Docker (added 2026-12-10)
`docker-compose.yml` + `apps/web/Dockerfile` run the same server via `apps/web/src/container.ts`. Inside the container it must listen on `0.0.0.0` for Docker to forward to it, so `startDashboard` has an explicit `container: { publishedPort }` option (not exposed by the CLI). Compensating controls: the compose file publishes only on the host's `127.0.0.1`; token and Host-header checks are unchanged (Host must be `localhost`/`127.0.0.1` with the published or internal port); the container runs as the data owner's UID with a read-only root filesystem, `cap_drop: ALL` and `no-new-privileges`. Only `~/.devforge` is mounted (read-write, for session delete) — no repositories, no keys.

## Consequences
- Works offline, on any Node ≥ 18.18, with no extra supply-chain surface.
- No multi-device sync, accounts, organisation views or settings editing yet — those arrive with the Next.js control plane and API in Phase 6, which can reuse the same read-model functions (`overview`, `skills`, `insights`, `audit` in `apps/web/src/data.ts`).
- Anyone with the token URL (e.g. pasted into chat, shell history of `--json` output) can read local session data while the server runs; the token is regenerated each start and the server stops on Ctrl+C.

## Alternatives considered
- **Next.js now**: requires Node ≥ 20 and a large dependency tree for a localhost read-only view; premature before auth/sync exist.
- **Static HTML export written to disk**: no server, but stale immediately and session deletion impossible.
- **Electron/Tauri desktop app**: heavier distribution and signing burden for no current benefit.
