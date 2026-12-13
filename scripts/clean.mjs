// Remove build output from every workspace (cross-platform `rm -rf packages/*/dist apps/*/dist`).
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

for (const group of ['packages', 'apps']) {
  if (!existsSync(group)) continue;
  for (const name of readdirSync(group)) rmSync(join(group, name, 'dist'), { recursive: true, force: true });
}
