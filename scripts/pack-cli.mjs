// Build a self-contained npm package for the CLI: `npm install -g devforge-ai` without cloning.
// The workspace packages (@devforge/core, @devforge/web) are private, so they are bundled into one file;
// third-party dependencies stay real, pinned npm dependencies (auditable, deduplicated by npm).
//
//   npm run build && node scripts/pack-cli.mjs        → release/devforge-ai-<version>.tgz
import { build } from 'esbuild';
import { chmodSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => JSON.parse(readFileSync(join(repo, p), 'utf8'));
const cli = read('apps/cli/package.json');
const core = read('packages/core/package.json');

// Third-party runtime deps of the CLI and everything it bundles, at the exact versions the repo tests with.
const deps = { ...core.dependencies, ...cli.dependencies };
for (const name of Object.keys(deps)) if (name.startsWith('@devforge/')) delete deps[name];

const out = join(repo, 'release', 'devforge-ai');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'dist', 'src'), { recursive: true });

// Keep the dist/src layout: the CLI reads ../../package.json and the dashboard serves ../static.
await build({
  entryPoints: [join(repo, 'apps/cli/dist/src/index.js')],
  outfile: join(out, 'dist/src/index.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node18.18',
  external: Object.keys(deps),
  legalComments: 'inline',
  logLevel: 'warning',
});
cpSync(join(repo, 'apps/web/dist/static'), join(out, 'dist/static'), { recursive: true });
cpSync(join(repo, 'LICENSE'), join(out, 'LICENSE'));

writeFileSync(
  join(out, 'package.json'),
  JSON.stringify(
    {
      name: 'devforge-ai',
      version: cli.version,
      description: 'AI pair for your terminal that adapts how much it does for you, and keeps an honest record of what you can do without it.',
      keywords: ['ai', 'cli', 'mentor', 'learning', 'claude', 'anthropic', 'openai', 'gemini', 'groq', 'azure'],
      license: 'MIT',
      repository: { type: 'git', url: 'git+https://github.com/stwins60/devforgeai.git', directory: 'apps/cli' },
      homepage: 'https://github.com/stwins60/devforgeai#readme',
      bugs: { url: 'https://github.com/stwins60/devforgeai/issues' },
      type: 'module',
      bin: { devforge: 'dist/src/index.js' },
      files: ['dist', 'LICENSE', 'README.md'],
      engines: read('package.json').engines,
      dependencies: deps,
    },
    null,
    2,
  ) + '\n',
);
writeFileSync(
  join(out, 'README.md'),
  `# devforge-ai

The DevForge AI command-line interface: an AI pair for your terminal that adapts how much it does for you.

\`\`\`bash
npm install -g devforge-ai
devforge doctor
devforge init --mode learning
devforge --provider mock ask "How should I add rate limiting to login?"   # offline demo, no key
\`\`\`

Providers: Anthropic, OpenAI, Azure AI Foundry, Groq, Gemini and any OpenAI-compatible server. See \`devforge provider list\`.

Full documentation, security model and source: https://github.com/stwins60/devforgeai
`,
);
chmodSync(join(out, 'dist/src/index.js'), 0o755);
// npm is npm.cmd on Windows, which only runs through a shell; the arguments here are fixed paths, quoted.
const win = process.platform === 'win32';
const packArgs = ['pack', '--silent', '--pack-destination', win ? `"${join(repo, 'release')}"` : join(repo, 'release')];
const tgz = execFileSync('npm', packArgs, { cwd: out, encoding: 'utf8', shell: win }).trim();
console.log(join(repo, 'release', tgz));
