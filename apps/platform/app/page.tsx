import Link from 'next/link';
import { currentUser } from '@/lib/auth';
import { INSTALL_COMMANDS, REPO_URL, loginCommand } from '@/lib/install';

const PILLARS = [
  {
    title: 'Assistance you dial in',
    body: 'Nine modes and seven assistance levels — from Socratic hints to full implementations. Learning mode withholds finished code until you ask for more; production mode helps you ship.',
  },
  {
    title: 'Proof, not vibes',
    body: 'After a session, DevForge asks about the code you just touched. Only verified answers and independent work move your competency profile — AI-assisted output never does.',
  },
  {
    title: 'Safe by default',
    body: 'Secrets, .env files, keys and Terraform state never reach the model. Commands run without a shell, risky ones need your approval, and production changes are blocked unless you allow them.',
  },
];

const steps = () => [
  ['devforge init', 'Set up the repo and pick a mode'],
  ['devforge ask "why does this retry loop leak?"', 'Get help at the level you chose'],
  ['devforge verify', 'Show you understood it'],
  [`${loginCommand()} && devforge sync`, 'See your progress here'],
];

export default async function Landing({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [user, sp] = await Promise.all([currentUser(), searchParams]);
  return (
    <>
      {sp.signed_out && (
        <p role="status" className="border-b border-zinc-800 bg-zinc-900 px-6 py-2 text-center text-sm text-zinc-300">You have been logged out.</p>
      )}
      <section className="mx-auto max-w-6xl px-6 pb-16 pt-20 sm:pt-28">
        <p className="text-sm font-medium uppercase tracking-widest text-forge-400">AI-assisted engineering</p>
        <h1 className="mt-4 max-w-3xl text-4xl font-semibold tracking-tight sm:text-6xl">
          Build faster. Learn continuously. <span className="text-forge-400">Stay an engineer.</span>
        </h1>
        <p className="mt-6 max-w-2xl text-lg text-zinc-400">
          DevForge is an AI pair for your terminal and editor that adapts how much it does for you — and keeps an honest record of what you can do without it.
        </p>
        <div className="mt-10 flex flex-wrap gap-3">
          {user ? (
            <Link href="/dashboard" className="rounded-md bg-forge-500 px-5 py-2.5 font-medium text-zinc-950 hover:bg-forge-400">Go to your dashboard</Link>
          ) : (
            <>
              <Link href="/signup" className="rounded-md bg-forge-500 px-5 py-2.5 font-medium text-zinc-950 hover:bg-forge-400">Create a free account</Link>
              <Link href="/login" className="rounded-md border border-zinc-700 px-5 py-2.5 text-zinc-200 hover:border-zinc-500">Log in</Link>
            </>
          )}
        </div>
      </section>

      <section aria-labelledby="why" className="border-t border-zinc-800/80 bg-zinc-900/30">
        <div className="mx-auto max-w-6xl px-6 py-16">
          <h2 id="why" className="sr-only">Why DevForge</h2>
          <div className="grid gap-6 md:grid-cols-3">
            {PILLARS.map((p) => (
              <div key={p.title} className="rounded-xl border border-zinc-800 bg-zinc-950 p-6">
                <h3 className="font-semibold text-zinc-100">{p.title}</h3>
                <p className="mt-3 text-sm leading-6 text-zinc-400">{p.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="how" className="mx-auto max-w-6xl px-6 py-16">
        <h2 id="install" className="text-2xl font-semibold tracking-tight">Install</h2>
        <p className="mt-2 text-sm text-zinc-400">
          Needs Node.js 18.18+ (20 or 22 recommended) and git. One command, no clone needed. The{' '}
          <a href={`${REPO_URL}/releases`} className="text-forge-400 underline-offset-4 hover:underline">release</a> is built and tested in CI from{' '}
          <a href={REPO_URL} className="text-forge-400 underline-offset-4 hover:underline">the open-source code</a>:
        </p>
        <pre className="mt-4 overflow-x-auto rounded-md border border-zinc-800 bg-zinc-950 p-4 font-mono text-sm text-zinc-200">{INSTALL_COMMANDS}</pre>
        <p className="mt-3 text-sm text-zinc-500">
          Check it with <code className="font-mono">devforge doctor</code>. No API key? Add <code className="font-mono">--provider mock</code> to try it offline.
        </p>

        <h2 id="how" className="mt-14 text-2xl font-semibold tracking-tight">How it works</h2>
        <ol className="mt-8 grid gap-4 md:grid-cols-2">
          {steps().map(([cmd, text], i) => (
            <li key={cmd} className="flex gap-4 rounded-xl border border-zinc-800 p-5">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-zinc-800 text-sm text-zinc-300">{i + 1}</span>
              <div>
                <code className="font-mono text-sm text-forge-400">{cmd}</code>
                <p className="mt-1 text-sm text-zinc-400">{text}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="mt-8 text-sm text-zinc-500">
          Works in the terminal and in VS Code. Sync is opt-in: nothing leaves your machine until you run <code className="font-mono">devforge sync</code>, and transcripts are only uploaded if you add <code className="font-mono">--include-transcripts</code>.
        </p>
      </section>
    </>
  );
}
