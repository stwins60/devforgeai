import { Command } from 'commander';
import { stringify as stringifyYaml } from 'yaml';
import {
  DEFAULT_PROFILE,
  DevForgeError,
  activeProfile,
  createProfile,
  deleteProfile,
  getSetting,
  isValidProfileName,
  listProfiles,
  profileExists,
  projectConfigPath,
  resolveWorkspace,
  setActiveProfile,
  setSetting,
  settingKeys,
  unsetSetting,
  userConfigPath,
} from '@devforge/core';
import { existsSync } from 'node:fs';
import { ask, c, info, isInteractive, printJson, type GlobalOptions } from '../ui.js';

type Opts = () => GlobalOptions;

const SHELLS = ['sh', 'fish', 'powershell', 'cmd'] as const;
type Shell = (typeof SHELLS)[number];

/** A line that sets DEVFORGE_PROFILE in the current shell (for `eval "$(devforge profile env work)"`). */
export function shellLine(shell: Shell, name: string): string {
  switch (shell) {
    case 'fish':
      return `set -gx DEVFORGE_PROFILE ${name}`;
    case 'powershell':
      return `$env:DEVFORGE_PROFILE = "${name}"`;
    case 'cmd':
      return `set DEVFORGE_PROFILE=${name}`;
    default:
      return `export DEVFORGE_PROFILE=${name}`;
  }
}

function defaultShell(): Shell {
  if (process.platform === 'win32') return 'powershell';
  return /fish$/.test(process.env.SHELL ?? '') ? 'fish' : 'sh';
}

export function registerProfileCommands(program: Command, opts: Opts): void {
  const profile = program
    .command('profile')
    .description('Separate DevForge identities (e.g. work and personal): own config, login and history; switch per terminal')
    .addHelpText(
      'after',
      `
Pick a profile:
  for one command          devforge --profile work ask "…"
  for this terminal        eval "$(devforge profile env work)"     (PowerShell: devforge profile env work | Invoke-Expression)
  for new terminals        devforge profile use work
DEVFORGE_PROFILE (this terminal) wins over \`profile use\` (the saved default).`,
    );

  profile
    .command('list')
    .description('List profiles, which one is active here, and their logins')
    .action(() => {
      const o = opts();
      const rows = listProfiles();
      if (o.json) return printJson(rows);
      for (const p of rows) {
        const login = p.login ? `${p.login.email} on ${p.login.url}` : c.dim('not logged in');
        info(`${p.active ? c.green('*') : ' '} ${p.name.padEnd(16)} ${login}`);
      }
      const a = activeProfile();
      info(c.dim(`\nActive here: ${a.name} (${a.source === 'env' ? 'DEVFORGE_PROFILE / --profile' : a.source === 'file' ? 'saved default' : 'default'})`));
    });

  profile
    .command('show')
    .description('Show the active profile and where its data lives')
    .action(() => {
      const o = opts();
      const a = activeProfile();
      const p = listProfiles().find((x) => x.name === a.name)!;
      const data = { name: a.name, source: a.source, home: p.home, config: userConfigPath(), login: p.login ?? null };
      if (o.json) return printJson(data);
      for (const [k, v] of Object.entries(data)) info(`  ${k.padEnd(8)} ${v && typeof v === 'object' ? `${v.email} on ${v.url}` : String(v)}`);
    });

  profile
    .command('create <name>')
    .description('Create a profile (lowercase letters, digits, - and _)')
    .option('--from <profile>', "copy that profile's settings (never its login or history)")
    .option('--use', 'also make it the default for new terminals')
    .action((name: string, cmd: { from?: string; use?: boolean }) => {
      const o = opts();
      const created = createProfile(name, { from: cmd.from });
      if (cmd.use) setActiveProfile(name);
      if (o.json) return printJson({ created: true, ...created, active: Boolean(cmd.use) });
      info(c.green(`✓ Created profile ${name}`) + c.dim(` (${created.home})`));
      if (cmd.from) info(c.dim(`  settings copied from ${cmd.from}`));
      info(cmd.use ? `  Now the default for new terminals.` : `  Use it: devforge profile use ${name}   or for this terminal: eval "$(devforge profile env ${name})"`);
      info(c.dim(`  Then log in for it: devforge --profile ${name} login`));
    });

  profile
    .command('use <name>')
    .description('Make a profile the default for new terminals')
    .action((name: string) => {
      const o = opts();
      setActiveProfile(name);
      const envOverride = process.env.DEVFORGE_PROFILE?.trim();
      if (o.json) return printJson({ default: name, overriddenHereBy: envOverride && envOverride !== name ? envOverride : null });
      info(c.green(`✓ Default profile: ${name}`));
      if (envOverride && envOverride !== name) {
        info(c.yellow(`  This terminal still uses "${envOverride}" (DEVFORGE_PROFILE / --profile). Switch it: eval "$(devforge profile env ${name})"`));
      }
    });

  profile
    .command('env <name>')
    .description('Print the shell line that switches this terminal to a profile (eval it)')
    .option('--shell <shell>', `${SHELLS.join(' | ')} (default: detected)`)
    .action((name: string, cmd: { shell?: string }) => {
      if (!isValidProfileName(name) || !profileExists(name)) throw new DevForgeError('not_found', `Profile "${name}" does not exist.`, `Create it: devforge profile create ${name}`);
      const shell = (cmd.shell ?? defaultShell()) as Shell;
      if (!SHELLS.includes(shell)) throw new DevForgeError('usage', `--shell must be one of ${SHELLS.join(', ')}.`);
      process.stdout.write(shellLine(shell, name) + '\n');
    });

  profile
    .command('delete <name>')
    .description('Delete a profile and its local data (config, sessions, evidence); log out of it first')
    .option('-y, --yes', 'do not ask for confirmation')
    .action(async (name: string, cmd: { yes?: boolean }) => {
      const o = opts();
      if (name === DEFAULT_PROFILE) throw new DevForgeError('usage', 'The default profile cannot be deleted. Use `devforge data purge` to clear its data.');
      if (!cmd.yes) {
        if (!isInteractive(o)) throw new DevForgeError('permission_denied', `Deleting profile "${name}" needs --yes when not interactive.`);
        const answer = await ask(`Delete profile "${name}" and all its local sessions and evidence? Type the name to confirm: `);
        if (answer.trim() !== name) {
          info('Not deleted.');
          return;
        }
      }
      const home = deleteProfile(name);
      if (o.json) return printJson({ deleted: true, name, home });
      info(c.green(`✓ Deleted profile ${name}`) + c.dim(` (${home})`));
    });
}

/** `devforge config get|set|unset|keys` (attached to the existing `config` command). */
export function registerConfigEditCommands(config: Command, opts: Opts): void {
  const target = (o: GlobalOptions, project?: boolean): { path: string; scope: 'user' | 'project' } => {
    if (!project) return { path: userConfigPath(), scope: 'user' };
    const path = projectConfigPath(resolveWorkspace(o.cwd ?? process.cwd()).root);
    if (!existsSync(path)) throw new DevForgeError('not_found', 'This project has no .devforge/config.yaml.', 'Run `devforge init` first.');
    return { path, scope: 'project' };
  };

  config
    .command('keys')
    .description('List the settings you can change with `config set`')
    .action(() => {
      const o = opts();
      const keys = settingKeys();
      if (o.json) return printJson(keys);
      for (const k of keys) info(`  ${k.key.padEnd(36)} ${c.dim(k.type)}${k.userOnly ? c.dim(' (user config only)') : ''}`);
    });

  config
    .command('get <key>')
    .description('Print one setting from your user config (or --project)')
    .option('--project', "read the project's .devforge/config.yaml instead")
    .action((key: string, cmd: { project?: boolean }) => {
      const o = opts();
      const t = target(o, cmd.project);
      const value = getSetting(t.path, key, t.scope);
      if (o.json) return printJson({ key, value: value ?? null, file: t.path, set: value !== undefined });
      if (value === undefined) info(c.dim(`${key} is not set in ${t.path} (the default or another layer applies; see devforge config show)`));
      else process.stdout.write(typeof value === 'object' ? stringifyYaml(value) : `${String(value)}\n`);
    });

  config
    .command('set <key> <value>')
    .description('Change one setting in your user config (or --project), e.g. config set assistance.default_mode learning')
    .option('--project', "write the project's .devforge/config.yaml instead (shared with your team if committed)")
    .action((key: string, value: string, cmd: { project?: boolean }) => {
      const o = opts();
      const t = target(o, cmd.project);
      const saved = setSetting(t.path, key, value, t.scope);
      if (o.json) return printJson({ key, value: saved, file: t.path });
      info(c.green(`✓ ${key} = ${JSON.stringify(saved)}`) + c.dim(` → ${t.path}`));
    });

  config
    .command('unset <key>')
    .description('Remove one setting from your user config (or --project) so the default applies')
    .option('--project', "edit the project's .devforge/config.yaml instead")
    .action((key: string, cmd: { project?: boolean }) => {
      const o = opts();
      const t = target(o, cmd.project);
      const removed = unsetSetting(t.path, key, t.scope);
      if (o.json) return printJson({ key, removed, file: t.path });
      info(removed ? c.green(`✓ Removed ${key}`) + c.dim(` from ${t.path}`) : c.dim(`${key} was not set in ${t.path}.`));
    });
}
