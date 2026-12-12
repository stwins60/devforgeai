import { publicUrl } from './config';

export const REPO_URL = 'https://github.com/stwins60/devforgeai';

/** DevForge isn't on npm yet, so the CLI is installed from source. Keep in sync with README "Quick start". */
export const INSTALL_COMMANDS = `git clone ${REPO_URL}.git
cd devforgeai
npm install
npm run build
npm link -w devforge-ai   # puts \`devforge\` on your PATH`;

/** `devforge login` for this deployment (the CLI defaults to http://localhost:3000). */
export function loginCommand(): string {
  return `devforge login --url ${publicUrl().origin}`;
}
