# DevForge in GitHub pull requests

`devforge review --ci` reviews a diff without prompts and prints structured findings:

```bash
devforge review --ci --branch origin/main --format sarif   --fail-on high   > devforge.sarif
devforge review --ci --branch origin/main --format markdown --fail-on none   > review.md
devforge review --ci --staged --format json
```

| Option | Values | Default |
|---|---|---|
| `--format` | `sarif` (GitHub code scanning), `json`, `markdown` (PR comment) | `markdown` |
| `--fail-on` | `critical`, `high`, `medium`, `low`, `info`, `none`; exit code 1 when a finding is at or above it | `high` |

Findings come from the configured model and are validated as JSON. Findings about files that are
not in the reviewed diff are dropped (and counted). Sensitive files are removed from the diff and
secrets are redacted before anything is sent, exactly as in `devforge review`.

## Example workflow

Save as `.github/workflows/devforge-review.yml` in **your** repository and add your provider key as a
repository secret (e.g. `OPENAI_API_KEY`). Pin the release you have reviewed.

```yaml
name: devforge-review
on:
  pull_request:

permissions:
  contents: read
  security-events: write   # upload SARIF
  pull-requests: write     # optional: post the Markdown summary

jobs:
  review:
    # Secrets are not available to pull requests from forks; skip them.
    if: github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm install -g https://github.com/stwins60/devforgeai/releases/download/v0.2.0/devforge-ai-0.2.0.tgz
      - name: Review the pull request diff
        env:
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
        run: |
          devforge --provider openai --model gpt-5 review --ci --branch "origin/${{ github.base_ref }}" \
            --format sarif --fail-on none > devforge.sarif
          devforge --provider openai --model gpt-5 review --ci --branch "origin/${{ github.base_ref }}" \
            --format markdown --fail-on high > review.md
      - uses: github/codeql-action/upload-sarif@v3
        if: always()
        with:
          sarif_file: devforge.sarif
          category: devforge
      - name: Comment the summary
        if: always()
        run: gh pr comment "${{ github.event.pull_request.number }}" --body-file review.md --edit-last || gh pr comment "${{ github.event.pull_request.number }}" --body-file review.md
        env:
          GH_TOKEN: ${{ github.token }}
```

The example calls the model twice for clarity; to save tokens run it once with `--format json` and
convert, or keep only the format you use.

## Notes and limits

- The repository content is untrusted input to the model; DevForge wraps it as data, but a model can
  still be misled. Treat findings as review comments, not as verified facts or a merge gate on their own.
- Do not run this on `pull_request_target` with a checkout of the PR head: that would give untrusted
  code access to your secrets.
- A GitHub **App** (installable bot that comments without a workflow) is not built yet; this workflow
  is the supported route.
