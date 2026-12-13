import { globToRegExp } from '../context/glob.js';

/**
 * Files that are never placed into model context automatically, regardless of configuration.
 * Organisation/project configuration may add to this list but cannot remove from it.
 */
export const BUILTIN_SENSITIVE_PATTERNS: readonly string[] = [
  '.env',
  '.env.*',
  '**/.env',
  '**/.env.*',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  '*.jks',
  '*.keystore',
  '**/id_rsa*',
  '**/id_dsa*',
  '**/id_ecdsa*',
  '**/id_ed25519*',
  '*.tfstate',
  '*.tfstate.*',
  '**/*.tfvars',
  '**/.aws/credentials',
  '**/credentials.json',
  '**/service-account*.json',
  '**/kubeconfig',
  '**/.kube/config',
  '**/secrets/**',
  '**/*secret*.yaml',
  '**/*secret*.yml',
  '**/.npmrc',
  '**/.pypirc',
  '**/.netrc',
  '**/.git-credentials',
  '**/.htpasswd',
];

const ALLOWED_EXAMPLES = /(^|\/)\.env\.(example|sample|template)$/i;

export class SensitiveFileMatcher {
  private readonly regexes: RegExp[];
  constructor(extraPatterns: readonly string[] = []) {
    // Case-insensitive everywhere: on Windows and macOS `.ENV` or `Secrets/` is the same file as `.env` or `secrets/`.
    // Over-excluding on a case-sensitive Linux filesystem is the safe direction.
    this.regexes = [...BUILTIN_SENSITIVE_PATTERNS, ...extraPatterns].map((p) => new RegExp(globToRegExp(p).source, 'i'));
  }
  /** `relPath` must be repository-relative with forward slashes. */
  isSensitive(relPath: string): boolean {
    if (ALLOWED_EXAMPLES.test(relPath)) return false;
    return this.regexes.some((r) => r.test(relPath));
  }
}
