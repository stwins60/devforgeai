import { publicUrl } from './config';

export const REPO_URL = 'https://github.com/stwins60/devforgeai';

/** Latest published CLI release (set by scripts/bump-version.mjs). */
export const CLI_VERSION = '0.3.0';

/** Install from npm. Keep in sync with README "Quick start". */
export const INSTALL_COMMANDS = `npm install -g devforge-ai
devforge --version`;

/** `devforge login` for this deployment (the CLI defaults to http://localhost:3000). */
export function loginCommand(): string {
  return `devforge login --url ${publicUrl().origin}`;
}
