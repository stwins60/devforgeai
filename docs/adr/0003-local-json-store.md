# ADR-0003: Local persistence as JSON/JSONL files

- Status: Accepted · Date: 2026-12-10

## Context
The stack lists SQLite for local persistence. On the supported runtime (Node ≥18.18): `node:sqlite` requires Node 22.5+; `better-sqlite3` requires native compilation/prebuilds, complicating `npm i -g`, Windows and air-gapped installs. Slice data volume is small (sessions, evidence, audit).

## Decision
Store under `DEVFORGE_HOME` (default `~/.devforge`): `config.yaml`, `org-policy.yaml`, `state.json`, `audit.jsonl`, `projects/<projectId>/{project.json,evidence.jsonl,sessions/<id>.json}`. `projectId = sha256(realpath(repoRoot)).slice(0,16)`. Atomic writes (temp + rename), dir `0700`, files `0600`. All access goes through a `Store` interface.

No repository source code is persisted except inside session transcripts, which the user can inspect and delete (`devforge session delete`).

## Consequences
- Zero native deps; human-inspectable data; trivial export.
- No indexed queries — fine until thousands of sessions; listing scans a directory.
- Concurrent writers (two CLI processes) can race on `state.json`; last write wins. Acceptable for slice.

## Alternatives
- better-sqlite3 — revisit when querying needs grow or Node 22 is the floor (`node:sqlite`).
- LevelDB/LMDB — native deps, same problem.
