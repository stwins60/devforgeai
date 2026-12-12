/**
 * Initial skill taxonomy. Deliberately small and explicit: detection is keyword-based and
 * transparent (we can always explain *why* a skill was attributed), not model-inferred.
 */
export interface SkillDefinition {
  id: string;
  name: string;
  category: 'language' | 'infrastructure' | 'tooling' | 'practice' | 'cloud' | 'data';
  keywords: string[];
  fileExtensions?: string[];
}

export const SKILLS: readonly SkillDefinition[] = [
  { id: 'typescript', name: 'TypeScript', category: 'language', keywords: ['typescript', 'tsconfig', 'interface', 'generic type'], fileExtensions: ['.ts', '.tsx'] },
  { id: 'javascript', name: 'JavaScript / Node.js', category: 'language', keywords: ['javascript', 'node.js', 'nodejs', 'npm', 'promise', 'async/await'], fileExtensions: ['.js', '.mjs', '.cjs', '.jsx'] },
  { id: 'python', name: 'Python', category: 'language', keywords: ['python', 'pip', 'django', 'flask', 'fastapi', 'pytest'], fileExtensions: ['.py'] },
  { id: 'go', name: 'Go', category: 'language', keywords: ['golang', 'goroutine', 'go module'], fileExtensions: ['.go'] },
  { id: 'java', name: 'Java / JVM', category: 'language', keywords: ['java', 'spring', 'maven', 'gradle', 'jvm'], fileExtensions: ['.java', '.kt'] },
  { id: 'rust', name: 'Rust', category: 'language', keywords: ['rust', 'cargo', 'borrow checker'], fileExtensions: ['.rs'] },
  { id: 'bash', name: 'Bash / Shell', category: 'language', keywords: ['bash', 'shell script', 'zsh'], fileExtensions: ['.sh', '.bash'] },
  { id: 'sql', name: 'SQL & Databases', category: 'data', keywords: ['sql', 'postgres', 'mysql', 'query', 'index', 'transaction', 'database'], fileExtensions: ['.sql'] },
  { id: 'terraform', name: 'Terraform', category: 'infrastructure', keywords: ['terraform', 'hcl', 'tfstate', 'terraform module', 'provider block'], fileExtensions: ['.tf'] },
  { id: 'kubernetes', name: 'Kubernetes', category: 'infrastructure', keywords: ['kubernetes', 'k8s', 'kubectl', 'pod', 'crashloopbackoff', 'helm', 'deployment.yaml'] },
  { id: 'docker', name: 'Containers / Docker', category: 'infrastructure', keywords: ['docker', 'dockerfile', 'container', 'image layer'] },
  { id: 'aws', name: 'AWS', category: 'cloud', keywords: ['aws', 'vpc', 'subnet', 'iam', 's3', 'ec2', 'lambda', 'ecs', 'rds', 'cloudwatch'] },
  { id: 'git', name: 'Git', category: 'tooling', keywords: ['git', 'rebase', 'merge conflict', 'cherry-pick', 'reflog', 'branch'] },
  { id: 'ci-cd', name: 'CI/CD', category: 'tooling', keywords: ['ci/cd', 'pipeline', 'github actions', 'gitlab ci', 'jenkins', 'workflow'] },
  { id: 'testing', name: 'Testing', category: 'practice', keywords: ['test', 'unit test', 'integration test', 'mock', 'coverage', 'tdd'] },
  { id: 'security', name: 'Application Security', category: 'practice', keywords: ['security', 'vulnerability', 'xss', 'csrf', 'injection', 'authentication', 'authorization', 'rate limit', 'secret'] },
  { id: 'networking', name: 'Networking', category: 'infrastructure', keywords: ['dns', 'tcp', 'http', 'tls', 'cidr', 'load balancer', 'nat'] },
  { id: 'architecture', name: 'System Architecture', category: 'practice', keywords: ['architecture', 'microservice', 'scalab', 'event-driven', 'queue', 'cache', 'high availability', 'design'] },
  { id: 'debugging', name: 'Debugging & Troubleshooting', category: 'practice', keywords: ['debug', 'error', 'crash', 'stack trace', 'exception', 'troubleshoot', 'failing'] },
];

export function skillById(id: string): SkillDefinition | undefined {
  return SKILLS.find((s) => s.id === id);
}

function wordMatch(text: string, kw: string): boolean {
  const escaped = kw.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}`, 'i').test(text);
}

/** Detect skills from free text and file paths. Returns ids ordered by evidence strength. */
export function detectSkills(text: string, filePaths: readonly string[] = []): string[] {
  const scores = new Map<string, number>();
  for (const s of SKILLS) {
    let score = 0;
    for (const kw of s.keywords) if (wordMatch(text, kw)) score += 2;
    if (s.fileExtensions) for (const f of filePaths) if (s.fileExtensions.some((e) => f.toLowerCase().endsWith(e))) score += 1;
    if (score > 0) scores.set(s.id, score);
  }
  return [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}
