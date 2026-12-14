# DevForge in GitHub pull requests

Two ways to run it: the **DevForge Action** (shortest), or the CLI in your own workflow steps. Both run
`devforge review --ci`; for other CI systems (Jenkins, GitLab, Azure Pipelines, Bitbucket, CircleCI) see
[CI.md](CI.md).

## The DevForge Action

Save as `.github/workflows/devforge-review.yml` in **your** repository and add your provider key as a
repository secret (here `ANTHROPIC_API_KEY`). Pin the release you have reviewed.

```yaml
name: devforge-review
on:
  pull_request:

permissions:
  contents: read
  security-events: write   # upload SARIF to code scanning
  pull-requests: write     # post / update the summary comment

jobs:
  review:
    # Secrets are not available to pull requests from forks; skip them.
    if: github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: stwins60/devforgeai@v0.3.0
        with:
          provider: anthropic
          model: claude-opus-5-5
          fail-on: high
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
```

One model call produces everything: findings in **code scanning** (SARIF), one **PR comment** that is
updated on each push (not a new comment every time), the Markdown in the **job summary**, and JSON and
JUnit files whose paths are step outputs.

| Input | Default | |
|---|---|---|
| `provider`, `model` | repository config | e.g. `anthropic` / `claude-opus-5-5`, `openai` / `gpt-5` |
| `base` | the PR's base branch | branch to diff against |
| `fail-on` | `high` | `critical`, `high`, `medium`, `low`, `info`, `none` |
| `upload-sarif` | `true` | needs `security-events: write` (and code scanning available for the repo) |
| `comment` | `true` | needs `pull-requests: write` |
| `version` | the Action's own version | `devforge-ai` version installed from npm |
| `working-directory` | `.` | |

Outputs: `findings` (count), `sarif`, `json`, `markdown`, `junit` (file paths), e.g. to upload them with
`actions/upload-artifact`. The step fails after uploading and commenting when a finding is at or above
`fail-on`, so the reports are there even for a failing run.

## The CLI in your own steps

```yaml
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm install -g devforge-ai@0.3.0
      - name: Review the pull request diff
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          BASE: ${{ github.base_ref }}
        run: |
          devforge --provider anthropic --model claude-opus-5-5 review --ci --branch "origin/$BASE" \
            --format markdown --fail-on high --output sarif=devforge.sarif > review.md
      - uses: github/codeql-action/upload-sarif@v3
        if: always()
        with:
          sarif_file: devforge.sarif
          category: devforge
```

| Option | Values | Default |
|---|---|---|
| `--format` | `sarif`, `json`, `markdown`, `junit`, `codequality` (printed on stdout) | `markdown` |
| `--output` | `<format>=<file>`, repeatable: more reports from the same model call | none |
| `--fail-on` | `critical`, `high`, `medium`, `low`, `info`, `none`; exit code 1 when a finding is at or above it | `high` |

Findings come from the configured model and are validated as JSON. Findings about files that are not in
the reviewed diff are dropped (and counted). Sensitive files are removed from the diff and secrets are
redacted before anything is sent, exactly as in `devforge review`.

## Notes and limits

- The repository content is untrusted input to the model; DevForge wraps it as data, but a model can
  still be misled. Treat findings as review comments, not as verified facts or a merge gate on their own.
- Do not run this on `pull_request_target` with a checkout of the PR head: that would give untrusted
  code access to your secrets.
- Pass inputs such as branch names through `env:` (as above), never by pasting `${{ … }}` into a `run:`
  script: that is how workflow script injection happens. The Action does this internally.
- A GitHub **App** (installable bot that comments without a workflow) is not built yet.
