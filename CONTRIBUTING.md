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

### Cutting a release

1. Describe the changes under `## [Unreleased]` in `CHANGELOG.md` (the release refuses an empty section).
2. **Actions → cut-release → Run workflow** on `main`, choosing `patch`, `minor` or `major` (or an exact version).

`cut-release` runs `scripts/bump-version.mjs`. The script sets the version in `apps/cli`, the VS Code extension, the lockfile, the platform's install snippet, the install URLs and pins in the docs, and the GitHub Action (`action.yml` installs the `devforge-ai` version of its own tag, and examples reference `stwins60/devforgeai@vX.Y.Z`), and moves `[Unreleased]` under the new version. The workflow then runs the tests, pushes a `Release vX.Y.Z` commit and tag to `main`, and calls `release.yml`. That workflow tests again, packs and smoke-installs the CLI, and creates a GitHub Release with the tarball, the `.vsix` and the changelog section as notes. It then publishes to npm (with provenance) and to the VS Code Marketplace when those are configured. Steps that are already done are skipped, so a failed run can be re-run.

The Action is usable from the tag as soon as the release exists. Listing it on the GitHub Marketplace is a manual step: edit the GitHub Release and tick *Publish this Action to the GitHub Marketplace*.

If branch protection stops Actions from pushing to `main`, do the same locally:

```bash
node scripts/bump-version.mjs patch        # prints the new version
git commit -am "Release v<version>" && git tag v<version> && git push origin main v<version>
```

Pushing a `v*` tag runs `release.yml` on its own.

### npm publishing

- `devforge-ai` was first published as 0.2.0 on 2026-12-13, from CI with `NPM_TOKEN`. npm put that first version through *staged publishing* and validated it before it went live. If the account changes, the first publish of a new package name has to be done from a maintainer's machine:
  ```bash
  npm login
  npm run pack:cli
  npm publish ./release/devforge-ai-<version>.tgz --access public
  ```
- **Then, from CI.** Preferred: trusted publishing, which needs no stored secret. On npmjs.com go to `devforge-ai` → Settings → Trusted publisher → GitHub Actions and enter repository `stwins60/devforgeai` and workflow `release.yml`. Then set the repository **variable** `NPM_TRUSTED_PUBLISHING` to `true` (Settings → Secrets and variables → Actions → Variables). The alternative is a repository **secret** `NPM_TOKEN`: a granular token with publish rights for `devforge-ai` only.
- With neither configured, npm publishing is skipped. Users can still install from the GitHub Release:
  ```bash
  npm install -g https://github.com/stwins60/devforgeai/releases/download/v0.3.0/devforge-ai-0.3.0.tgz
  ```
- The VS Code extension goes to the Marketplace only when the `VSCE_PAT` secret is set (publisher `devforge`).

## Reporting bugs and ideas

Use the issue templates. For bugs, include `devforge doctor --json` output, your OS and Node version, and steps to reproduce. **Never paste API keys, tokens or private code.**

Security issues: please follow [`SECURITY.md`](SECURITY.md) instead of opening a public issue.

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
