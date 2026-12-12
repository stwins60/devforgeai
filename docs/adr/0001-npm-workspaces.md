# ADR-0001: npm workspaces now; pnpm + Turborepo later

- Status: Accepted · Date: 2026-12-10

## Context
The target design names pnpm workspaces + Turborepo. The development host has Node 18.19 and npm 9 but no pnpm or corepack; installing global tools modifies the host. The slice has two packages (`packages/core`, `apps/cli`).

## Decision
Use **npm workspaces** with a root `package.json` (`workspaces: ["packages/*", "apps/*"]`) and plain `tsc --build` project references. Defer Turborepo until more than three packages need cached/parallel build orchestration.

## Consequences
- Zero extra tooling; `npm ci` works everywhere Node does.
- Slower installs and no strict dependency isolation (phantom deps possible) — mitigated by each package declaring its own deps.
- Migration to pnpm is mechanical: add `pnpm-workspace.yaml`, replace `workspace:` versions, regenerate lockfile.

## Alternatives
- pnpm via `npx pnpm@9`: workable but every contributor/CI step needs it; no benefit at two packages.
- Yarn Berry: PnP friction with editor tooling.
