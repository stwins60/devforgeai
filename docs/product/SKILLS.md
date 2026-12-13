# Skill taxonomy

DevForge attributes sessions, verification questions and assessments to **skills**. Attribution is
transparent: every skill comes from a keyword, a file extension or a manifest entry, and
`devforge skills --infer` shows the reasons. Nothing here is model-inferred.

## Levels

| Category | Examples | Notes |
|---|---|---|
| `language` | typescript, javascript, python, go, java, rust, csharp, bash | Detected from extensions and keywords |
| `framework` | react, nextjs, express, django, fastapi, spring | Has a `parent` (react → javascript, nextjs → react) |
| `infrastructure`, `cloud`, `tooling`, `data` | terraform, kubernetes, docker, aws, git, ci-cd, sql | |
| `practice`, `domain` | testing, security, architecture, debugging, auth, observability, performance | |

`devforge skills --taxonomy` lists the effective taxonomy.

## Adding your own skills (`skills.yaml`)

Put team- or domain-specific skills in `~/.devforge/skills.yaml` (yours) or `.devforge/skills.yaml`
(shared with the repository):

```yaml
version: 1
skills:
  - id: payments            # lowercase letters, digits and dashes
    name: Payments domain
    category: domain        # language | framework | infrastructure | tooling | practice | cloud | data | domain
    keywords: [ledger, settlement, refund]
    file_extensions: [.pay] # optional
    parent: security        # optional, must be a known skill
```

Rules:

- A `skills.yaml` can **add** skills. It can never redefine or rename a built-in skill (a warning is shown instead).
- The repository file is read after the user file, so it can refine a user-defined skill with the same id.
- An invalid or oversized (>256 KB) file is ignored with a warning; DevForge keeps working.
- Skills only label activity and evidence. Proficiency still moves only with verification or independent results.

## Repository inference

`devforge skills --infer` lists the skills a repository exercises, using source file extensions,
`package.json` dependencies, `requirements.txt`/`pyproject.toml`, Maven/Gradle build files, `go.mod`,
`Cargo.toml`, Dockerfiles, CI workflow files and test file names. A framework implies its parent
language. This is a description of the repository, not evidence about the developer.
