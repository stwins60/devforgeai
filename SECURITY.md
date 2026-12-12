# Security Policy

DevForge handles source code, API keys and command execution, so we take security reports seriously.

## Reporting a vulnerability

**Please don't open a public issue.** Use GitHub's private reporting instead: **Security → Report a vulnerability** on this repository.

Include:
- what is affected (CLI, VS Code extension, web platform, local dashboard, core)
- steps to reproduce or a proof of concept
- the impact you expect (for example: secret disclosure, command execution, account takeover)

We aim to acknowledge reports within 5 working days and to agree on a disclosure timeline with you. Credit is given in the release notes unless you prefer otherwise.

## Scope

In scope:
- secrets or excluded files reaching a model provider
- command execution bypassing the permission engine
- path traversal outside the workspace
- assistance-policy bypass through repository content
- authentication, session or tenant-isolation flaws in the web platform
- token exposure in the local dashboard

Out of scope:
- issues requiring a compromised local machine or user account
- model output quality
- the documented limitations in [`KNOWN_LIMITATIONS.md`](docs/development/KNOWN_LIMITATIONS.md)

## Supported versions

DevForge is alpha software. Only the latest `main` gets security fixes.

The design-level analysis is in [`docs/security/THREAT_MODEL.md`](docs/security/THREAT_MODEL.md).
