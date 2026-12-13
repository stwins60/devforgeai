# DevForge MCP server

`devforge mcp` runs a [Model Context Protocol](https://modelcontextprotocol.io) server on stdio
(newline-delimited JSON-RPC 2.0) for the repository it is started in. Any MCP host (an editor or
another AI agent) can then use DevForge's context selection and mentor **under the developer's
assistance policy**.

## Configure a host

```json
{
  "mcpServers": {
    "devforge": { "command": "devforge", "args": ["mcp"], "cwd": "/path/to/repo" }
  }
}
```

Global flags work as usual, e.g. `["--provider", "openai", "mcp"]`. The server reads the same config,
mode and local store as the CLI, with a fresh engine per call so `devforge mode …` applies immediately.

## Tools

| Tool | What it does |
|---|---|
| `devforge_policy` | Current mode, level, ceiling and the reasons |
| `devforge_context` `{query}` | The context DevForge would select: redacted files, plus excluded files and why |
| `devforge_ask` `{question}` | Mentor answer at the developer's level (output guard applies) |
| `devforge_explain` `{path, start_line?, end_line?, question?}` | Explain a file; sensitive and outside-workspace paths refused |
| `devforge_review` `{target?: working\|staged\|branch, base?}` | Review a diff with sensitive files removed |
| `devforge_competency` | The evidence-based competency profile |

Answers start with a header such as `[DevForge · mode learning · level 2 (Conceptual hints)]` so the
host can see that hints, not code, are intentional.

## Deliberately not exposed

- **Running commands or writing files.** The calling model is not the developer and cannot approve anything; use the CLI.
- **Verification answers.** Competency evidence must come from the developer, not from the calling model.
- **Raw `.env`, keys or other sensitive files**: refused exactly as in the CLI.

An active assessment (`devforge assess`) blocks `ask`, `explain` and `review` over MCP as well.
