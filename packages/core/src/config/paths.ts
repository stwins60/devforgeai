import { homedir } from 'node:os';
import { join } from 'node:path';

/** Root of all local DevForge data. Override with DEVFORGE_HOME (used by tests and portable installs). */
export function devforgeHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.DEVFORGE_HOME && env.DEVFORGE_HOME.trim() !== '' ? env.DEVFORGE_HOME : join(homedir(), '.devforge');
}

export const PROJECT_DIR = '.devforge';
export const PROJECT_CONFIG_FILE = 'config.yaml';
export const IGNORE_FILE = '.devforgeignore';
export const INSTRUCTIONS_FILE = 'DEVFORGE.md';

export function userConfigPath(env?: NodeJS.ProcessEnv): string {
  return join(devforgeHome(env), 'config.yaml');
}

export function orgPolicyPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.DEVFORGE_ORG_POLICY && env.DEVFORGE_ORG_POLICY.trim() !== ''
    ? env.DEVFORGE_ORG_POLICY
    : join(devforgeHome(env), 'org-policy.yaml');
}

export function projectConfigPath(root: string): string {
  return join(root, PROJECT_DIR, PROJECT_CONFIG_FILE);
}
