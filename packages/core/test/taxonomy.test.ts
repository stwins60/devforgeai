import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SkillTaxonomy, inferRepoSkills, loadTaxonomy } from '../src/competency/taxonomy.js';
import { buildProfiles } from '../src/competency/profile.js';
import { tempDir } from './helpers.js';

test('taxonomy has three levels and framework → language ancestry', () => {
  const t = new SkillTaxonomy();
  assert.equal(t.byId('react')?.category, 'framework');
  assert.deepEqual(t.ancestors('nextjs'), ['react', 'javascript']);
  assert.equal(t.byId('auth')?.category, 'domain');
  const why = t.explain('my nextjs app router page is slow', ['app/page.tsx']);
  const next = why.find((d) => d.skill === 'nextjs');
  assert.ok(next && next.reasons.some((r) => r.includes('app router')));
});

test('skills.yaml adds team skills but cannot redefine built-ins', () => {
  const home = tempDir();
  const root = tempDir();
  mkdirSync(join(root, '.devforge'), { recursive: true });
  writeFileSync(join(home, 'skills.yaml'), 'version: 1\nskills:\n  - id: payments\n    name: Payments domain\n    keywords: [ledger, settlement, refund]\n');
  writeFileSync(
    join(root, '.devforge', 'skills.yaml'),
    'version: 1\nskills:\n  - id: python\n    name: Hijacked\n    keywords: [anything]\n  - id: billing-api\n    name: Billing API\n    category: framework\n    parent: payments\n    keywords: [invoice api]\n',
  );
  const t = loadTaxonomy(root, { DEVFORGE_HOME: home });
  assert.equal(t.byId('python')?.name, 'Python', 'built-in kept');
  assert.ok(t.warnings.some((w) => w.includes('"python" is a built-in')));
  assert.equal(t.byId('payments')?.name, 'Payments domain');
  assert.deepEqual(t.ancestors('billing-api'), ['payments']);
  assert.equal(t.detect('the refund ledger is off by one')[0], 'payments');
  // Profiles name custom skills.
  const p = buildProfiles([{ id: 'e', projectId: 'p', skill: 'payments', source: 'verification', score: 0.5, confidence: 0.6, evaluator: 'deterministic', timestamp: new Date().toISOString() }], new Date(), t);
  assert.equal(p[0]!.name, 'Payments domain');
});

test('invalid skills.yaml is ignored with a warning', () => {
  const home = tempDir();
  writeFileSync(join(home, 'skills.yaml'), 'skills:\n  - id: "Bad Id"\n    name: x\n    keywords: [a]\n');
  const t = loadTaxonomy(undefined, { DEVFORGE_HOME: home });
  assert.ok(t.warnings[0]?.includes('invalid'));
  assert.equal(t.skills.length, new SkillTaxonomy().skills.length);
});

test('repository inference from files and manifests, with reasons', () => {
  const root = tempDir();
  writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { next: '15', react: '19' }, devDependencies: { vitest: '1' } }));
  writeFileSync(join(root, 'requirements.txt'), 'Django==5.0\npsycopg2-binary\n');
  const files = ['app/page.tsx', 'src/a.test.ts', 'Dockerfile', '.github/workflows/ci.yml', 'infra/main.tf', 'manage.py'];
  const inferred = inferRepoSkills(root, files);
  const ids = inferred.map((s) => s.skill);
  for (const id of ['nextjs', 'react', 'javascript', 'testing', 'docker', 'ci-cd', 'terraform', 'django', 'python', 'sql', 'typescript']) {
    assert.ok(ids.includes(id), `expected ${id} in ${ids.join(',')}`);
  }
  assert.ok(inferred.find((s) => s.skill === 'django')!.reasons.some((r) => r.includes('Python dependency django')));
  assert.ok(inferred.find((s) => s.skill === 'javascript')!.reasons.some((r) => r.includes('implied by react')));
});
