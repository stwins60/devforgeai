# Contributing to DevForge AI

Thanks for your interest! Bug reports, docs fixes, tests, new providers and editor integrations are all welcome.

## Ground rules

- **Be honest about what works.** Never claim a test passed, a feature works or a model was evaluated unless it actually happened. Update [`IMPLEMENTATION_STATUS.md`](docs/development/IMPLEMENTATION_STATUS.md) and [`KNOWN_LIMITATIONS.md`](docs/development/KNOWN_LIMITATIONS.md) when behaviour changes.
- **Security rules aren't optional.** Keys come only from environment variables (or OS keychains). Repository content and model output are untrusted. Commands never run through a shell. When you're unsure, open an issue first.
- **Keep it proportionate.** Prefer the smallest change that solves the problem. New runtime dependencies need a reason in the PR description, and they're pinned to exact versions.
- **Record significant decisions.** Architecture or security trade-offs get an ADR in [`docs/adr`](docs/adr). Copy the format of an existing one.

## Getting set up

```bash
npm install
npm run build
npm test            # core, CLI, local dashboard and VS Code extension suites
npm run typecheck
```

- The CLI and core support Node ≥ 18.18. The web platform (`apps/platform`) needs Node ≥ 20.9.
- Platform end-to-end tests need Postgres: `docker compose up -d db platform`, then `DEVFORGE_PLATFORM_URL=http://localhost:3000 node --test apps/platform/test/e2e.test.mjs`.
- Use `--provider mock` to exercise the CLI without an API key.

## Where things live

| Change | Package |
|---|---|
| Policy, context, security, providers, tools, storage, verification | `packages/core` (add tests in `packages/core/test`) |
| CLI commands and output | `apps/cli` (black-box tests in `apps/cli/test`) |
| VS Code UI | `apps/vscode-extension` (logic in `src/controller.ts`, tested via `test/fake-vscode.cjs`) |
| Web accounts, sync, dashboard | `apps/platform` |
| Local dashboard | `apps/web` |

Business logic belongs in `packages/core`, so every surface behaves the same.

## Pull requests

1. Fork the repo and create a branch from `main`.
2. Add or update tests. Bug fixes should include a test that fails without the fix.
3. Run `npm test` and `npm run typecheck` locally. CI also runs `npm audit`.
4. Update docs when you change behaviour: the CLI spec, README, status and limitations.
5. Describe *what* changed and *why*, and how you verified it.

Small, focused PRs get reviewed fastest.

## Releasing (maintainers)

The CLI is published to npm as `devforge-ai`. The workspace packages are private, so `scripts/pack-cli.mjs` bundles them into one self-contained package (`release/devforge-ai-<version>.tgz`). Third-party dependencies stay pinned in that package.

```bash
npm run pack:cli                                     # build + pack
npm install -g ./release/devforge-ai-<version>.tgz       # try it like a user would
```

- **Without npm:** push a tag `v<version>`. Without the `NPM_TOKEN` secret, the release workflow skips npm and still creates a GitHub Release with the package attached. Users then install with:
  ```bash
  npm install -g https://github.com/stwins60/devforgeai/releases/download/v0.1.2/devforge-ai-0.1.2.tgz
  ```
- **First npm publish** (creates the package, from your machine):
  ```bash
  npm login
  npm publish ./release/devforge-ai-<version>.tgz --access public
  ```
- **After that:**
  1. Bump `version` in `apps/cli/package.json`.
  2. Update `CHANGELOG.md`.
  3. Push a tag `v<version>`.

  `.github/workflows/release.yml` then tests, packs, smoke-installs, publishes with npm provenance (repository secret `NPM_TOKEN`, a granular token limited to `devforge-ai`) and creates a GitHub Release with the tarball.

## Reporting bugs and ideas

Use the issue templates. For bugs, include `devforge doctor --json` output, your OS and Node version, and steps to reproduce. **Never paste API keys, tokens or private code.**

Security issues: please follow [`SECURITY.md`](SECURITY.md) instead of opening a public issue.

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
