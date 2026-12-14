// Bump the release version everywhere it is recorded, and roll CHANGELOG [Unreleased] into the new version.
//
//   node scripts/bump-version.mjs patch|minor|major|<x.y.z> [--date YYYY-MM-DD]   → prints the new version
//
// Files: apps/cli/package.json, apps/vscode-extension/package.json (kept in step so every release can go
// to the Marketplace), package-lock.json, apps/platform/lib/install.ts, CHANGELOG.md, and the release-tarball
// install references (`releases/download/vX/devforge-ai-X.tgz`, `devforge-ai@X` and the GitHub Action
// `stwins60/devforgeai@vX`) in README.md, CONTRIBUTING.md and docs/integrations/*.md (docs without any are
// left alone), and the default `version` the GitHub Action (action.yml) installs.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

export function nextVersion(current, spec) {
  const m = SEMVER.exec(current);
  if (!m) throw new Error(`current version "${current}" is not x.y.z`);
  const [maj, min, pat] = m.slice(1).map(Number);
  let next;
  if (spec === 'patch') next = `${maj}.${min}.${pat + 1}`;
  else if (spec === 'minor') next = `${maj}.${min + 1}.0`;
  else if (spec === 'major') next = `${maj + 1}.0.0`;
  else if (SEMVER.test(spec ?? '')) next = spec;
  else throw new Error(`expected patch, minor, major or x.y.z, got "${spec}"`);
  const cmp = (a, b) => a.split('.').map(Number).reduce((r, x, i) => r || x - b.split('.').map(Number)[i], 0);
  if (cmp(next, current) <= 0) throw new Error(`new version ${next} must be greater than ${current}`);
  return next;
}

export function rollChangelog(text, version, date) {
  if (!text.includes('## [Unreleased]')) throw new Error('CHANGELOG.md has no "## [Unreleased]" section');
  if (text.includes(`## [${version}]`)) throw new Error(`CHANGELOG.md already has a section for ${version}`);
  const after = text.slice(text.indexOf('## [Unreleased]') + '## [Unreleased]'.length);
  const body = after.slice(0, after.search(/\n## \[|$/)).trim();
  if (!body) throw new Error('CHANGELOG [Unreleased] is empty: describe the release before cutting it');
  return text.replace('## [Unreleased]', `## [Unreleased]\n\n## [${version}] — ${date}`);
}

function main() {
  const args = process.argv.slice(2);
  const spec = args[0];
  const di = args.indexOf('--date');
  const date = di >= 0 ? args[di + 1] : new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) throw new Error('--date must be YYYY-MM-DD');

  const path = (p) => join(repo, p);
  const read = (p) => readFileSync(path(p), 'utf8');
  const out = new Map(); // every new file content is computed first, so a failure leaves the tree untouched
  const setJson = (p, fn) => {
    const v = JSON.parse(read(p));
    fn(v);
    out.set(p, JSON.stringify(v, null, 2) + '\n');
  };
  const edit = (p, fn) => {
    const before = read(p);
    const after = fn(before);
    if (after === before) throw new Error(`${p}: nothing to update (expected the current version in it)`);
    out.set(p, after);
  };

  const old = JSON.parse(read('apps/cli/package.json')).version;
  const next = nextVersion(old, spec);
  out.set('CHANGELOG.md', rollChangelog(read('CHANGELOG.md'), next, date));
  setJson('apps/cli/package.json', (v) => (v.version = next));
  setJson('apps/vscode-extension/package.json', (v) => (v.version = next));
  setJson('package-lock.json', (lock) => {
    for (const k of ['apps/cli', 'apps/vscode-extension']) if (lock.packages?.[k]) lock.packages[k].version = next;
  });
  edit('apps/platform/lib/install.ts', (s) => s.replace(`CLI_VERSION = '${old}'`, `CLI_VERSION = '${next}'`));
  const url = (v) => `releases/download/v${v}/devforge-ai-${v}.tgz`;
  const pin = (v) => `devforge-ai@${v}`;
  const actionRef = (v) => `stwins60/devforgeai@v${v}`;
  edit('action.yml', (s) => s.replace(`default: '${old}'`, `default: '${next}'`).replaceAll(actionRef(old), actionRef(next)));
  for (const doc of ['README.md', 'CONTRIBUTING.md', 'docs/integrations/GITHUB.md', 'docs/integrations/CI.md']) {
    if (!existsSync(path(doc))) continue;
    const before = read(doc);
    const after = before.replaceAll(url(old), url(next)).replaceAll(pin(old), pin(next)).replaceAll(actionRef(old), actionRef(next));
    if (after !== before) out.set(doc, after);
  }
  for (const [p, content] of out) writeFileSync(path(p), content);

  process.stdout.write(next + '\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main();
  } catch (e) {
    process.stderr.write(`bump-version: ${e.message}\n`);
    process.exit(1);
  }
}
