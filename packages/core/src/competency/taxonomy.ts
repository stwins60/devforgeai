import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { devforgeHome, PROJECT_DIR } from '../config/paths.js';

/**
 * Skill taxonomy. Deliberately explicit: detection is keyword-, extension- and manifest-based and
 * transparent (we can always explain *why* a skill was attributed), not model-inferred.
 *
 * Three levels: languages, frameworks (with a `parent` language) and domains/practices.
 * Teams can add skills in `skills.yaml` (user: ~/.devforge/skills.yaml, repo: .devforge/skills.yaml);
 * added skills can never replace or rename a built-in one.
 */
export const SKILL_CATEGORIES = ['language', 'framework', 'infrastructure', 'tooling', 'practice', 'cloud', 'data', 'domain'] as const;
export type SkillCategory = (typeof SKILL_CATEGORIES)[number];

export interface SkillDefinition {
  id: string;
  name: string;
  category: SkillCategory;
  keywords: string[];
  fileExtensions?: string[];
  /** Broader skill this one specialises (e.g. react → javascript). */
  parent?: string;
  /** Where the definition came from (built-in or a skills.yaml path). */
  source?: string;
}

export const SKILLS: readonly SkillDefinition[] = [
  // languages
  { id: 'typescript', name: 'TypeScript', category: 'language', keywords: ['typescript', 'tsconfig', 'interface', 'generic type'], fileExtensions: ['.ts', '.tsx'] },
  { id: 'javascript', name: 'JavaScript / Node.js', category: 'language', keywords: ['javascript', 'node.js', 'nodejs', 'npm', 'promise', 'async/await'], fileExtensions: ['.js', '.mjs', '.cjs', '.jsx'] },
  { id: 'python', name: 'Python', category: 'language', keywords: ['python', 'pip', 'pytest', 'virtualenv'], fileExtensions: ['.py'] },
  { id: 'go', name: 'Go', category: 'language', keywords: ['golang', 'goroutine', 'go module'], fileExtensions: ['.go'] },
  { id: 'java', name: 'Java / JVM', category: 'language', keywords: ['java', 'maven', 'gradle', 'jvm'], fileExtensions: ['.java', '.kt'] },
  { id: 'rust', name: 'Rust', category: 'language', keywords: ['rust', 'cargo', 'borrow checker'], fileExtensions: ['.rs'] },
  { id: 'csharp', name: 'C# / .NET', category: 'language', keywords: ['c#', '.net', 'dotnet', 'nuget'], fileExtensions: ['.cs'] },
  { id: 'bash', name: 'Bash / Shell', category: 'language', keywords: ['bash', 'shell script', 'zsh'], fileExtensions: ['.sh', '.bash'] },
  { id: 'sql', name: 'SQL & Databases', category: 'data', keywords: ['sql', 'postgres', 'mysql', 'query', 'index', 'transaction', 'database'], fileExtensions: ['.sql'] },
  // frameworks
  { id: 'react', name: 'React', category: 'framework', parent: 'javascript', keywords: ['react', 'jsx', 'usestate', 'useeffect', 'component'], fileExtensions: ['.jsx', '.tsx'] },
  { id: 'nextjs', name: 'Next.js', category: 'framework', parent: 'react', keywords: ['next.js', 'nextjs', 'app router', 'server component', 'getserversideprops'] },
  { id: 'express', name: 'Express', category: 'framework', parent: 'javascript', keywords: ['express', 'middleware', 'req.body'] },
  { id: 'django', name: 'Django', category: 'framework', parent: 'python', keywords: ['django', 'orm migration', 'manage.py'] },
  { id: 'fastapi', name: 'FastAPI / Flask', category: 'framework', parent: 'python', keywords: ['fastapi', 'flask', 'pydantic', 'uvicorn'] },
  { id: 'spring', name: 'Spring', category: 'framework', parent: 'java', keywords: ['spring', 'spring boot', '@autowired', 'bean'] },
  // infrastructure / cloud / tooling
  { id: 'terraform', name: 'Terraform', category: 'infrastructure', keywords: ['terraform', 'hcl', 'tfstate', 'terraform module', 'provider block'], fileExtensions: ['.tf'] },
  { id: 'kubernetes', name: 'Kubernetes', category: 'infrastructure', keywords: ['kubernetes', 'k8s', 'kubectl', 'pod', 'crashloopbackoff', 'helm', 'deployment.yaml'] },
  { id: 'docker', name: 'Containers / Docker', category: 'infrastructure', keywords: ['docker', 'dockerfile', 'container', 'image layer'] },
  { id: 'aws', name: 'AWS', category: 'cloud', keywords: ['aws', 'vpc', 'subnet', 'iam', 's3', 'ec2', 'lambda', 'ecs', 'rds', 'cloudwatch'] },
  { id: 'git', name: 'Git', category: 'tooling', keywords: ['git', 'rebase', 'merge conflict', 'cherry-pick', 'reflog', 'branch'] },
  { id: 'ci-cd', name: 'CI/CD', category: 'tooling', keywords: ['ci/cd', 'pipeline', 'github actions', 'gitlab ci', 'jenkins', 'workflow'] },
  { id: 'networking', name: 'Networking', category: 'infrastructure', keywords: ['dns', 'tcp', 'http', 'tls', 'cidr', 'load balancer', 'nat'] },
  // practices / domains
  { id: 'testing', name: 'Testing', category: 'practice', keywords: ['test', 'unit test', 'integration test', 'mock', 'coverage', 'tdd'] },
  { id: 'security', name: 'Application Security', category: 'practice', keywords: ['security', 'vulnerability', 'xss', 'csrf', 'injection', 'authorization', 'rate limit', 'secret'] },
  { id: 'architecture', name: 'System Architecture', category: 'practice', keywords: ['architecture', 'microservice', 'scalab', 'event-driven', 'queue', 'cache', 'high availability', 'design', 'adr', 'trade-off'] },
  { id: 'debugging', name: 'Debugging & Troubleshooting', category: 'practice', keywords: ['debug', 'error', 'crash', 'stack trace', 'exception', 'troubleshoot', 'failing', 'incident', 'outage'] },
  { id: 'auth', name: 'Authentication & Identity', category: 'domain', parent: 'security', keywords: ['authentication', 'login', 'oauth', 'jwt', 'session cookie', 'password hash', 'sso'] },
  { id: 'observability', name: 'Observability', category: 'domain', keywords: ['logging', 'metrics', 'tracing', 'opentelemetry', 'prometheus', 'alert', 'slo'] },
  { id: 'performance', name: 'Performance', category: 'domain', keywords: ['performance', 'latency', 'throughput', 'profil', 'memory leak', 'n+1'] },
];

function wordMatch(text: string, kw: string): boolean {
  const escaped = kw.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}`, 'i').test(text);
}

/* ------------------------------------------------------------------ custom skills (skills.yaml) */

const SkillIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/, 'skill ids are lowercase letters, digits and dashes');
export const SkillsFileSchema = z
  .object({
    version: z.literal(1).default(1),
    skills: z
      .array(
        z
          .object({
            id: SkillIdSchema,
            name: z.string().min(1).max(80),
            category: z.enum(SKILL_CATEGORIES).default('domain'),
            keywords: z.array(z.string().min(2).max(60)).min(1).max(40),
            file_extensions: z.array(z.string().regex(/^\.[A-Za-z0-9]{1,10}$/)).max(20).optional(),
            parent: SkillIdSchema.optional(),
          })
          .strict(),
      )
      .max(200)
      .default([]),
  })
  .strict();

export const SKILLS_FILE = 'skills.yaml';

export class SkillTaxonomy {
  readonly skills: readonly SkillDefinition[];
  readonly warnings: string[];
  private readonly byIdMap: Map<string, SkillDefinition>;

  constructor(extra: readonly SkillDefinition[] = [], warnings: string[] = []) {
    this.warnings = [...warnings];
    this.byIdMap = new Map(SKILLS.map((s) => [s.id, { ...s, source: 'built-in' }]));
    for (const s of extra) {
      const existing = this.byIdMap.get(s.id);
      if (existing?.source === 'built-in') {
        this.warnings.push(`skills.yaml: "${s.id}" is a built-in skill and cannot be redefined (${s.source}).`);
        continue;
      }
      this.byIdMap.set(s.id, s); // a repo file may refine a user-defined skill of the same id
    }
    for (const s of this.byIdMap.values()) {
      if (s.parent && !this.byIdMap.has(s.parent)) {
        this.warnings.push(`skills.yaml: parent "${s.parent}" of "${s.id}" is unknown; ignored.`);
        s.parent = undefined;
      }
    }
    this.skills = [...this.byIdMap.values()];
  }

  byId(id: string): SkillDefinition | undefined {
    return this.byIdMap.get(id);
  }

  ids(): string[] {
    return this.skills.map((s) => s.id);
  }

  /** Ancestors, nearest first (react → javascript). */
  ancestors(id: string): string[] {
    const out: string[] = [];
    let cur = this.byIdMap.get(id)?.parent;
    while (cur && !out.includes(cur)) {
      out.push(cur);
      cur = this.byIdMap.get(cur)?.parent;
    }
    return out;
  }

  /** Detect skills from free text and file paths. Returns ids ordered by evidence strength. */
  detect(text: string, filePaths: readonly string[] = []): string[] {
    return this.explain(text, filePaths).map((d) => d.skill);
  }

  /** Same as detect, with the reasons (matched keywords / file extensions) for transparency. */
  explain(text: string, filePaths: readonly string[] = []): { skill: string; score: number; reasons: string[] }[] {
    const out: { skill: string; score: number; reasons: string[] }[] = [];
    for (const s of this.skills) {
      let score = 0;
      const reasons: string[] = [];
      for (const kw of s.keywords) {
        if (wordMatch(text, kw)) {
          score += 2;
          reasons.push(`mentions "${kw}"`);
        }
      }
      if (s.fileExtensions) {
        const hits = filePaths.filter((f) => s.fileExtensions!.some((e) => f.toLowerCase().endsWith(e.toLowerCase())));
        if (hits.length) {
          score += hits.length;
          reasons.push(`${hits.length} ${s.fileExtensions.join('/')} file(s)`);
        }
      }
      if (score > 0) out.push({ skill: s.id, score, reasons });
    }
    return out.sort((a, b) => b.score - a.score);
  }
}

function readSkillsFile(path: string): { skills: SkillDefinition[]; warnings: string[] } {
  if (!existsSync(path)) return { skills: [], warnings: [] };
  try {
    if (statSync(path).size > 256_000) return { skills: [], warnings: [`${path} is larger than 256 KB; ignored.`] };
    const parsed = SkillsFileSchema.safeParse(parseYaml(readFileSync(path, 'utf8')) ?? {});
    if (!parsed.success) {
      return { skills: [], warnings: [`${path} is invalid and was ignored: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`] };
    }
    return {
      skills: parsed.data.skills.map((s) => ({
        id: s.id,
        name: s.name,
        category: s.category,
        keywords: s.keywords,
        fileExtensions: s.file_extensions,
        parent: s.parent,
        source: path,
      })),
      warnings: [],
    };
  } catch (e) {
    return { skills: [], warnings: [`${path} could not be read: ${(e as Error).message}`] };
  }
}

/** Built-in skills + ~/.devforge/skills.yaml + <repo>/.devforge/skills.yaml (repo last). */
export function loadTaxonomy(root?: string, env: NodeJS.ProcessEnv = process.env): SkillTaxonomy {
  const user = readSkillsFile(join(devforgeHome(env), SKILLS_FILE));
  const repo = root ? readSkillsFile(join(root, PROJECT_DIR, SKILLS_FILE)) : { skills: [], warnings: [] };
  return new SkillTaxonomy([...user.skills, ...repo.skills], [...user.warnings, ...repo.warnings]);
}

/* ------------------------------------------------------------------ repository inference */

export interface InferredSkill {
  skill: string;
  reasons: string[];
}

const PACKAGE_DEPS: Record<string, string> = {
  react: 'react', 'react-dom': 'react', next: 'nextjs', express: 'express', typescript: 'typescript',
  jest: 'testing', vitest: 'testing', mocha: 'testing', '@playwright/test': 'testing', '@opentelemetry/api': 'observability',
  passport: 'auth', jsonwebtoken: 'auth', 'next-auth': 'auth', pg: 'sql', mysql2: 'sql', prisma: 'sql',
};
const PY_DEPS: Record<string, string> = { django: 'django', fastapi: 'fastapi', flask: 'fastapi', pytest: 'testing', sqlalchemy: 'sql', psycopg2: 'sql', 'psycopg2-binary': 'sql' };

function readSmall(path: string, max = 512_000): string | undefined {
  try {
    if (!existsSync(path) || statSync(path).size > max) return undefined;
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * Infer the skills a repository exercises from its files and manifests. Used to explain which
 * skills a session touched; never used as evidence of proficiency.
 */
export function inferRepoSkills(root: string, files: readonly string[], taxonomy: SkillTaxonomy = new SkillTaxonomy()): InferredSkill[] {
  const reasons = new Map<string, Set<string>>();
  const add = (skill: string, why: string) => {
    if (!taxonomy.byId(skill)) return;
    const set = reasons.get(skill) ?? new Set<string>();
    set.add(why);
    reasons.set(skill, set);
  };
  const extCounts = new Map<string, number>();
  for (const f of files) {
    for (const s of taxonomy.skills) {
      if (s.fileExtensions?.some((e) => f.toLowerCase().endsWith(e.toLowerCase()))) extCounts.set(s.id, (extCounts.get(s.id) ?? 0) + 1);
    }
    const lower = f.toLowerCase();
    const base = lower.split('/').pop() ?? lower;
    if (base === 'dockerfile' || base.endsWith('.dockerfile') || base === 'docker-compose.yml' || base === 'compose.yaml') add('docker', f);
    if (lower.startsWith('.github/workflows/') || base === '.gitlab-ci.yml' || base === 'jenkinsfile') add('ci-cd', f);
    if (base === 'chart.yaml' || lower.includes('/k8s/') || lower.startsWith('k8s/')) add('kubernetes', f);
    if (/(^|\/)(test|tests|__tests__)\//.test(lower) || /\.(test|spec)\.[a-z]+$/.test(lower) || /^test_.*\.py$/.test(base)) add('testing', 'test files');
  }
  for (const [skill, n] of extCounts) add(skill, `${n} source file(s)`);

  const pkg = readSmall(join(root, 'package.json'));
  if (pkg) {
    try {
      const j = JSON.parse(pkg) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      for (const dep of Object.keys({ ...j.dependencies, ...j.devDependencies })) {
        const s = PACKAGE_DEPS[dep];
        if (s) add(s, `package.json depends on ${dep}`);
      }
    } catch {
      /* not JSON: ignore */
    }
  }
  const py = [readSmall(join(root, 'requirements.txt')), readSmall(join(root, 'pyproject.toml'))].filter(Boolean).join('\n').toLowerCase();
  for (const [dep, s] of Object.entries(PY_DEPS)) if (new RegExp(`(^|[^a-z0-9_-])${dep.replace(/[-]/g, '\\-')}([^a-z0-9_-]|$)`, 'm').test(py)) add(s, `Python dependency ${dep}`);
  const jvm = [readSmall(join(root, 'pom.xml')), readSmall(join(root, 'build.gradle')), readSmall(join(root, 'build.gradle.kts'))].filter(Boolean).join('\n');
  if (/spring-boot|org\.springframework/.test(jvm)) add('spring', 'Spring dependency in the build file');
  if (existsSync(join(root, 'go.mod'))) add('go', 'go.mod');
  if (existsSync(join(root, 'Cargo.toml'))) add('rust', 'Cargo.toml');

  // A framework implies its parent language.
  for (const skill of [...reasons.keys()]) for (const p of taxonomy.ancestors(skill)) add(p, `implied by ${skill}`);
  return [...reasons.entries()]
    .map(([skill, r]) => ({ skill, reasons: [...r].slice(0, 4) }))
    .sort((a, b) => b.reasons.length - a.reasons.length || a.skill.localeCompare(b.skill));
}

/* ------------------------------------------------------------------ defaults (built-in taxonomy) */

const DEFAULT_TAXONOMY = new SkillTaxonomy();

export function skillById(id: string): SkillDefinition | undefined {
  return DEFAULT_TAXONOMY.byId(id);
}

/** Detect skills with the built-in taxonomy. Prefer `engine.taxonomy.detect` to include custom skills. */
export function detectSkills(text: string, filePaths: readonly string[] = []): string[] {
  return DEFAULT_TAXONOMY.detect(text, filePaths);
}
