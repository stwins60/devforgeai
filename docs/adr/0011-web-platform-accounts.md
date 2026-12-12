# ADR-0011: Web platform with accounts (landing, sign up, log in, log out) and CLI sync

- Status: Accepted
- Date: 2026-12-10

## Context
The local dashboard (ADR-0009) shows one person's `~/.devforge` behind a per-run token. Users asked for a real web
product: a landing page, sign up, log in and log out. Accounts only mean something if each account has its own data,
so this needs a hosted service (spec §31, §35.4, §38, §39) and a way for the CLI to put data into it (`devforge login`,
`logout` in spec §40).

## Decision
- **`apps/platform`**: Next.js 16 (App Router, React 19, server components), Tailwind CSS 4, TypeScript. Requires Node ≥ 20.9
  (the CLI/core still support Node 18). Built as a standalone Docker image; `docker-compose.yml` adds PostgreSQL 17. Settings page (added 2026-12-12): users choose provider/model on `/settings` (table `user_settings`, migration 002). The CLI pulls it with `GET /api/v1/settings` during `devforge sync` and re-validates it before writing the user config (threat T25). Keys stay local. For public access there is an optional Cloudflare Tunnel (`docker-compose.cloudflare.yml`, added 2026-12-12). The tunnel is on the `edge` network with the platform only; the database network is `internal`; the local dashboard is on a separate network.
- **Database**: PostgreSQL via `pg` with plain SQL migrations (`apps/platform/migrations`, applied at start under an advisory
  lock). No ORM yet: six tables, hand-written parameterised queries. Prisma/Drizzle can come when the schema grows.
- **Auth (first-party, no third-party auth library)**:
  - Passwords: scrypt (N=2^15, r=8, p=3 — OWASP-equivalent cost), per-user salt, parameters stored in the hash string; 10–128 chars, no composition rules.
  - Browser sessions: 32-byte random token in an `HttpOnly; SameSite=Lax; Path=/` cookie (`Secure` when `DEVFORGE_PUBLIC_URL` is https); only `sha256(token)` is stored; 30-day expiry; logout deletes the row.
  - Forms are plain HTML posts to route handlers (work without JavaScript). CSRF: `Origin` must equal the public origin (or `Sec-Fetch-Site: same-origin`), plus SameSite cookies. Logout is POST-only.
  - Login: same error for unknown email and wrong password, constant work (dummy scrypt), throttled per account (10 / 15 min). Post-login `next=` accepts local paths only.
- **CLI login**: OAuth 2.0 Device Authorization Grant (RFC 8628). `devforge login` shows a code, the user approves it on `/device` while logged in, the CLI receives a `dfp_…` token (stored hashed server-side; locally in `~/.devforge/credentials.json`, mode 0600, never in config). Tokens are listed and revocable on the dashboard; `devforge logout` revokes server-side and deletes the file.
- **Sync** (`devforge sync`): explicit, idempotent upsert of projects (id + name only — never local paths), sessions and evidence. Transcripts (message text) are uploaded only with `--include-transcripts`. `--dry-run` shows counts. Data is scoped per user and only shown to that user.
- The local dashboard stays: it needs no account and no network.

## Consequences
- Two web surfaces: local (`apps/web`, zero-dep) and hosted (`apps/platform`). The competency calculation is shared (`@devforge/core/competency`).
- No email verification, password reset, MFA, OAuth/SSO, organisations or account deletion yet (KNOWN_LIMITATIONS).
- Rate limiting is in-memory (single instance).
- CSP is limited to framing/object/base/form restrictions; a nonce-based `script-src` is not yet configured.

## Alternatives considered
- **Auth.js / Better Auth / Clerk**: faster for OAuth providers, but credentials+DB sessions are small enough to own and audit; external IdPs come with SSO work.
- **Accounts on the local dashboard**: nothing to separate per account; would add passwords to a single-user tool.
- **NestJS API + separate Next.js frontend**: the spec allows "NestJS or equivalent"; Next route handlers cover the current API surface (`/api/v1/auth/*`, `/api/v1/me`, `/api/v1/sync`). Split out when the API grows.
