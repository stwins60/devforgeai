# ADR-0002: Single modular `@devforge/core` package

- Status: Accepted · Date: 2026-12-10

## Context
The proposed structure lists ~25 packages. With one consumer (the CLI), splitting now adds build graph, versioning and import overhead without independent release needs. The prompt itself warns against premature fragmentation.

## Decision
One package `@devforge/core` with internal modules: `config, assistance, context, security, providers, tools, storage, knowledge, competency, prompts, git, engine`. Clients import from the package root only. `apps/cli` (npm `devforge-ai`, bin `devforge`) contains I/O only.

Extraction trigger: a module needs independent versioning or a different runtime (e.g. the VS Code extension needs only `sdk` + `engine`, or the API needs `competency` without `tools`).

## Consequences
- Fast iteration; refactors across modules are cheap.
- Module boundaries rely on discipline; mitigate with an index per module and a lint rule (`no-restricted-imports`) later.

## Alternatives
- Full 25-package layout up front — rejected (YAGNI).
- Everything in the CLI — rejected: VS Code/MCP reuse is a core requirement.
