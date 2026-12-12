import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Suggest the project's validation command from its manifests. Suggestion only — still requires approval. */
export function detectValidationCommand(root: string): string | undefined {
  const pkg = join(root, 'package.json');
  if (existsSync(pkg)) {
    try {
      const json = JSON.parse(readFileSync(pkg, 'utf8')) as { scripts?: Record<string, string> };
      if (json.scripts?.test && !/no test specified/.test(json.scripts.test)) {
        if (existsSync(join(root, 'pnpm-lock.yaml'))) return 'pnpm test';
        if (existsSync(join(root, 'yarn.lock'))) return 'yarn test';
        return 'npm test';
      }
    } catch {
      /* ignore malformed manifest */
    }
  }
  if (existsSync(join(root, 'Cargo.toml'))) return 'cargo test';
  if (existsSync(join(root, 'go.mod'))) return 'go test ./...';
  if (existsSync(join(root, 'pyproject.toml')) || existsSync(join(root, 'pytest.ini'))) return 'pytest';
  if (existsSync(join(root, 'Makefile')) && /^test:/m.test(readFileSync(join(root, 'Makefile'), 'utf8'))) return 'make test';
  try {
    if (readdirSync(root).some((f) => f.endsWith('.tf'))) return 'terraform validate';
  } catch {
    /* ignore */
  }
  return undefined;
}
