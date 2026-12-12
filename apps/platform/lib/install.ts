import { publicUrl } from './config';

export const REPO_URL = 'https://github.com/stwins60/devforgeai';

/** Latest published CLI release (GitHub Release asset built by .github/workflows/release.yml). Bump on release. */
export const CLI_VERSION = '0.1.1';

/** One-line install from the GitHub Release (no clone, no npm account). Keep in sync with README "Quick start". */
export const INSTALL_COMMANDS = `npm install -g ${REPO_URL}/releases/download/v${CLI_VERSION}/devforge-ai-${CLI_VERSION}.tgz
devforge --version`;

/** `devforge login` for this deployment (the CLI defaults to http://localhost:3000). */
export function loginCommand(): string {
  return `devforge login --url ${publicUrl().origin}`;
}
