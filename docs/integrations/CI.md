# DevForge in CI/CD (Jenkins, GitLab, Azure Pipelines, Bitbucket, CircleCI, …)

`devforge review --ci` runs anywhere Node.js 20+ and git run. It never prompts, prints one report on
stdout, can write more reports to files, and sets the exit code from `--fail-on`, so any CI system can
gate on it. For GitHub there is a ready-made Action: see [GITHUB.md](GITHUB.md).

```bash
npm install -g devforge-ai@0.2.0
devforge --provider anthropic --model claude-opus-5-5 review --ci --branch origin/main \
  --format json --fail-on high \
  --output junit=reports/devforge-junit.xml \
  --output sarif=reports/devforge.sarif \
  --output codequality=reports/gl-code-quality.json \
  --output markdown=reports/devforge-review.md > reports/devforge.json
```

All the reports come from **one** model call.

| Format | Use it for |
|---|---|
| `sarif` | GitHub code scanning, Azure DevOps (SARIF SAST Scans Tab extension), Jenkins Warnings NG, SonarQube import |
| `junit` | Test results in Jenkins, GitLab, Azure Pipelines, CircleCI, Bitbucket, TeamCity, Buildkite. Findings at or above `--fail-on` are failing test cases; others are passing cases with the finding attached |
| `codequality` | GitLab Code Quality (shown inline in merge requests) |
| `markdown` | A pull/merge request comment or a job summary |
| `json` | Your own tooling |

| Exit code | Meaning |
|---|---|
| 0 | Review done; nothing at or above `--fail-on` |
| 1 | A finding is at or above `--fail-on` (or a general error; the message is on stderr) |
| 2 | Usage error (bad option, unknown format) |
| 3 | Configuration error (invalid config, a credential where a variable name belongs) |
| 4 | Provider problem (key not set, provider unreachable) |
| 6 | Blocked by policy (e.g. an assessment is active, or the org policy forbids the provider) |

## What every pipeline needs

1. **The base branch, with history.** `--branch origin/<base>` diffs from the merge-base, so fetch the
   base and avoid depth-1 clones (or run `git fetch --unshallow`). Without it, git reports a missing ref.
2. **The provider key as a CI secret**, in the variable the provider expects (`ANTHROPIC_API_KEY`,
   `OPENAI_API_KEY`, `AZURE_OPENAI_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY`). It is read from the
   environment, never from a file, and never printed.
3. **Only on change requests, only from trusted sources.** Each run is a paid model call. Do not expose
   the key to builds of untrusted forks.
4. **Pin the version** you have reviewed (`devforge-ai@0.2.0`); releases are published from GitHub
   Actions with npm provenance (`npm audit signatures` verifies it).

Sensitive files (`.env`, keys, `*.tfstate`, …) are removed from the diff and secrets are redacted before
anything is sent, exactly as on a laptop. The repository's own `.devforge/config.yaml` can choose the
provider and model; it cannot loosen an organisation policy installed on the agent.

## Jenkins (multibranch pipeline)

Needs the **Warnings Next Generation** plugin for `recordIssues` and the **JUnit** plugin. Store the key
as a *Secret text* credential (here `anthropic-api-key`).

```groovy
pipeline {
  agent { docker { image 'node:22' } }
  options { timeout(time: 15, unit: 'MINUTES') }
  stages {
    stage('DevForge review') {
      when { changeRequest() }
      steps {
        sh 'git fetch --no-tags origin "+refs/heads/${CHANGE_TARGET}:refs/remotes/origin/${CHANGE_TARGET}"'
        sh 'npm install -g devforge-ai@0.2.0'
        withCredentials([string(credentialsId: 'anthropic-api-key', variable: 'ANTHROPIC_API_KEY')]) {
          sh '''
            mkdir -p reports
            devforge --provider anthropic --model claude-opus-5-5 review --ci \
              --branch "origin/${CHANGE_TARGET}" --format markdown --fail-on high \
              --output sarif=reports/devforge.sarif --output junit=reports/devforge-junit.xml \
              > reports/devforge-review.md
          '''
        }
      }
      post {
        always {
          recordIssues tools: [sarif(pattern: 'reports/devforge.sarif', id: 'devforge', name: 'DevForge AI')]
          junit allowEmptyResults: true, testResults: 'reports/devforge-junit.xml'
          archiveArtifacts artifacts: 'reports/*', allowEmptyArchive: true
        }
      }
    }
  }
}
```

The `sh` step fails the stage on exit code 1 (`--fail-on high`). To report without failing, use
`--fail-on none` and let `recordIssues qualityGates: [...]` decide.

## GitLab CI

Add `ANTHROPIC_API_KEY` as a **masked, protected** CI/CD variable. Code Quality findings show inline in
the merge request; JUnit results show in the *Tests* tab.

```yaml
devforge-review:
  image: node:22
  stage: test
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
  variables:
    GIT_DEPTH: 0
  script:
    - git fetch --no-tags origin "+refs/heads/$CI_MERGE_REQUEST_TARGET_BRANCH_NAME:refs/remotes/origin/$CI_MERGE_REQUEST_TARGET_BRANCH_NAME"
    - npm install -g devforge-ai@0.2.0
    - mkdir -p reports
    - >
      devforge --provider anthropic --model claude-opus-5-5 review --ci
      --branch "origin/$CI_MERGE_REQUEST_TARGET_BRANCH_NAME" --format markdown --fail-on high
      --output codequality=reports/gl-code-quality.json --output junit=reports/devforge-junit.xml
      > reports/devforge-review.md
  artifacts:
    when: always
    paths: [reports/]
    reports:
      codequality: reports/gl-code-quality.json
      junit: reports/devforge-junit.xml
```

Variables from protected branches are not given to merge requests from forks, which is what you want.

## Azure Pipelines

Store the key as a **secret variable** (`ANTHROPIC_API_KEY`). Secret variables are not mapped into the
environment automatically, so map them explicitly with `env:`.

```yaml
trigger: none
pr:
  branches:
    include: [main]

pool:
  vmImage: ubuntu-latest

steps:
  - checkout: self
    fetchDepth: 0
  - task: NodeTool@0
    inputs:
      versionSpec: '22.x'
  - script: npm install -g devforge-ai@0.2.0
    displayName: Install DevForge
  - script: |
      set -o pipefail
      target="${SYSTEM_PULLREQUEST_TARGETBRANCH#refs/heads/}"
      git fetch --no-tags origin "+refs/heads/$target:refs/remotes/origin/$target"
      mkdir -p reports
      devforge --provider anthropic --model claude-opus-5-5 review --ci --branch "origin/$target" \
        --format markdown --fail-on high \
        --output sarif=reports/devforge.sarif --output junit=reports/devforge-junit.xml \
        > reports/devforge-review.md
    displayName: DevForge review
    env:
      ANTHROPIC_API_KEY: $(ANTHROPIC_API_KEY)
  - task: PublishTestResults@2
    condition: always()
    inputs:
      testResultsFormat: JUnit
      testResultsFiles: reports/devforge-junit.xml
      testRunTitle: DevForge AI review
  - task: PublishBuildArtifacts@1
    condition: always()
    inputs:
      PathtoPublish: reports
      ArtifactName: CodeAnalysisLogs   # the SARIF SAST Scans Tab extension reads this artifact
```

## Bitbucket Pipelines

Add `ANTHROPIC_API_KEY` as a **secured** repository variable.

```yaml
image: node:22

pipelines:
  pull-requests:
    '**':
      - step:
          name: DevForge review
          clone:
            depth: full
          script:
            - git fetch --no-tags origin "+refs/heads/$BITBUCKET_PR_DESTINATION_BRANCH:refs/remotes/origin/$BITBUCKET_PR_DESTINATION_BRANCH"
            - npm install -g devforge-ai@0.2.0
            - mkdir -p test-results
            - >
              devforge --provider anthropic --model claude-opus-5-5 review --ci
              --branch "origin/$BITBUCKET_PR_DESTINATION_BRANCH" --format markdown --fail-on high
              --output junit=test-results/devforge-junit.xml > devforge-review.md
          artifacts:
            - devforge-review.md
```

Bitbucket picks up JUnit files under `test-results/` automatically.

## CircleCI

Store the key in a **context** (here `devforge`) and restrict the context to trusted projects or groups.

```yaml
version: 2.1
jobs:
  devforge-review:
    docker:
      - image: cimg/node:22.12
    steps:
      - checkout
      - run:
          name: DevForge review
          command: |
            base="${DEVFORGE_BASE:-main}"
            git fetch --no-tags origin "+refs/heads/$base:refs/remotes/origin/$base"
            npm install -g devforge-ai@0.2.0
            mkdir -p reports
            devforge --provider anthropic --model claude-opus-5-5 review --ci --branch "origin/$base" \
              --format markdown --fail-on high --output junit=reports/devforge-junit.xml > reports/devforge-review.md
      - store_test_results:
          path: reports
      - store_artifacts:
          path: reports
workflows:
  review:
    jobs:
      - devforge-review:
          context: devforge
          filters:
            branches:
              ignore: main
```

CircleCI does not expose the pull request's base branch to the job; set `DEVFORGE_BASE` in the project
environment if your base is not `main`.

## Anything else (TeamCity, Buildkite, Drone, Woodpecker, a shell script)

The recipe is the same everywhere:

```bash
git fetch --no-tags origin "+refs/heads/$BASE:refs/remotes/origin/$BASE"
npm install -g devforge-ai@0.2.0
devforge --provider "$PROVIDER" --model "$MODEL" review --ci --branch "origin/$BASE" \
  --format markdown --fail-on high --output junit=devforge-junit.xml > devforge-review.md
```

then publish `devforge-junit.xml` with the system's JUnit support.

## Limits

- Findings come from an AI model reading the diff. Treat them as review comments, not verified facts,
  and not as the only gate before merging.
- These examples follow each system's documented features. The DevForge commands in them, and the
  report formats, are covered by DevForge's own tests, but this project does not run Jenkins, GitLab,
  Azure, Bitbucket or CircleCI itself. Report problems at https://github.com/stwins60/devforgeai/issues.
