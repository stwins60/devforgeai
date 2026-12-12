# ADR-0010: VS Code extension runs the shared core in-process

Status: Accepted (2026-12-10)

## Context
Phase 4 adds the editor interface. The spec requires the CLI, editor and MCP interfaces to share one engineering core rather than re-implement policy, context and storage. The extension must work under Remote-SSH / dev containers, where the repository and `git` live on the remote host.

## Decision
- `apps/vscode-extension` imports `@devforge/core` directly and esbuild bundles it (plus zod, yaml, the Anthropic SDK) into one CommonJS file (`dist/extension.js`). No language server or child process for now.
- `extensionKind: ["workspace"]`: the extension runs where the files are (remote host under Remote-SSH), so context gathering, git and command execution stay local to the repository.
- A small editor-agnostic `MentorController` adapts `EngineEvent`s to a typed webview protocol; `extension.ts` only wires VS Code APIs. A fresh engine per request picks up `.devforge/config.yaml` and `devforge mode` changes made from the CLI.
- API keys: environment variable first, else VS Code SecretStorage (OS keychain) under the configured `ai.api_key_env` name. Never written to settings or files.
- Command approval uses a modal dialog; high-risk commands require typing "yes" (same decision chain as the CLI).
- Code from answers is applied only via *Preview & apply*: diff view of the proposed edit → modal confirmation → one undoable `WorkspaceEdit`; refused if the file changed since the preview. Because the output guard runs before the webview, code blocks only exist at levels the policy allows.
- Webview: nonce-based CSP (`default-src 'none'`), no inline handlers, all model output rendered with DOM `textContent`; messages from the webview are type-checked before use.
- Packaging: a small script builds the `.vsix` (vsce needs Node ≥ 20; host is Node 18).

## Consequences
- One source of truth for behaviour; the CLI and editor see the same sessions, modes and evidence.
- Bundle is ~2.7 MB (mostly the SDK); acceptable for now.
- Inline completions, JetBrains/Neovim, and an LSP-style protocol for non-TypeScript editors are deferred; when a second editor family arrives the controller protocol becomes the integration contract.

## Alternatives considered
- Spawning the CLI with `--json` per request: simpler isolation, but loses streaming granularity and adds process overhead per keystroke-level feature later.
- A local daemon/LSP: right for multiple editors; premature with one.
