# DevForge AI for VS Code

The DevForge mentor inside your editor, on the same engine and configuration as the `devforge` CLI.

- **Mentor sidebar** (activity bar → DevForge): chat about this codebase with streaming answers. The assistance level follows your mode; **Hint** raises it one step; you can always ask for a full solution.
- **Explain Selected Code** (`Ctrl+Alt+E`), **Review This Code**, **Explain This Error** (uses the diagnostics at the cursor) — from the editor context menu.
- **Review Uncommitted / Staged Changes**, **Run Validation Command** (approval dialog; high-risk commands require typing "yes"), **Preview Context** (see what would be sent).
- **Test My Understanding**: short questions about the conversation; results are stored locally as competency evidence.
- **Preview & apply** on code blocks: shows a diff against the active editor and applies only after you confirm (single undoable edit).
- **Mode** in the status bar and sidebar — shared with `devforge mode`.
- **API keys** via *DevForge: Set API Key*, stored in VS Code SecretStorage (OS keychain), never in files.

Sensitive files (`.env`, keys, Terraform state, secrets) are never sent; secrets are redacted; repository content is treated as untrusted.
