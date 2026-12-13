# Assessments and the debugging simulator

`devforge assess` and `devforge simulate` give you work to do **without AI help**, scored only by a
deterministic validator (tests). They are the strongest evidence in your competency profile
(`independent`, evaluator `deterministic`).

## Flow

```bash
devforge assess                 # list tasks (built-in + this repo's)
devforge assess javascript      # start the next unpassed task for a skill (or give a task id)
# … edit the files in the folder it prints (see TASK.md there) …
devforge assess --submit        # run the validator, record the score
devforge assess --abandon       # stop without recording anything

devforge simulate               # debugging scenarios: a simulated incident report + buggy code
devforge simulate debug-cart-total
devforge assess --submit        # same submit for both
```

While a task is active, the project is held in **assessment mode**: `ask`, `hint`, `chat` and the
VS Code extension give no solution content, whatever `--mode`, config or an earlier session says.

## Scoring

- Built-in tasks run in a private folder under `~/.devforge/assessments/<attempt>/`, never in your repo.
- Their test files are **restored from DevForge's copy before validation**, so editing tests cannot change the result.
- Built-in validators are DevForge's own fixed commands (`node --test --test-reporter=tap <file>`), pre-approved for that folder only.
- Score = passed / total tests (TAP, Python unittest and pytest summaries are understood); otherwise exit code 0 = 1, else 0.
- Confidence is 0.85 with three or more tests, 0.7 with fewer, 0.6 when only the exit code is known.

## Repository tasks

Teams can add tasks in `.devforge/assessments/<name>.yaml`:

```yaml
version: 1
id: fix-flaky-retry          # lowercase, digits, dashes
skill: testing               # must exist in the taxonomy (see SKILLS.md)
kind: exercise               # or debugging (then it is listed by `devforge simulate`)
title: Make the retry test deterministic
instructions: |
  tests/retry.test.ts fails intermittently. Find out why and fix the code, not the test.
validate: npm test -- tests/retry.test.ts
```

Repository validators are **untrusted**: they run in the repository through the normal permission
system (interactive approval or `permissions.allowed_commands`; denied in non-interactive mode).
Invalid files are ignored with a warning.

## Limits

- Built-in tasks need only Node. There is no remote sandbox yet: the simulator runs locally.
- Assessments measure what the tests check. A passing score is evidence, not proof of mastery.
