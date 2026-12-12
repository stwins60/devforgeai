import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import type { Evidence } from '@devforge/core';
import { buildProfiles, type SkillProfile } from '@devforge/core/competency';
import { currentUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { INSTALL_COMMANDS, loginCommand } from '@/lib/install';
import { getSettings } from '@/lib/settings';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Dashboard' };

const BAND_STYLE: Record<string, string> = {
  not_assessed: 'text-zinc-500',
  foundational: 'text-sky-300',
  developing: 'text-teal-300',
  proficient: 'text-emerald-300',
  advanced: 'text-lime-300',
  expert: 'text-forge-400',
};

function when(d: Date | string | null): string {
  if (!d) return '—';
  return new Date(d).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

export default async function Dashboard() {
  const user = await currentUser();
  if (!user) redirect('/login?next=/dashboard');

  const q = db();
  const [counts, evidenceRows, recent, modes, tokens, settings] = await Promise.all([
    q.query<{ projects: number; sessions: number }>(
      'SELECT (SELECT count(*)::int FROM projects WHERE user_id = $1) AS projects, (SELECT count(*)::int FROM sessions WHERE user_id = $1) AS sessions',
      [user.id],
    ),
    q.query<{ data: Evidence }>('SELECT data FROM evidence WHERE user_id = $1', [user.id]),
    q.query<{ id: string; title: string; kind: string; mode: string; level: number; created_at: Date; project: string | null }>(
      `SELECT s.id, s.title, s.kind, s.mode, s.level, s.created_at, p.name AS project
       FROM sessions s LEFT JOIN projects p ON p.user_id = s.user_id AND p.id = s.project_id
       WHERE s.user_id = $1 ORDER BY s.created_at DESC LIMIT 15`,
      [user.id],
    ),
    q.query<{ mode: string; n: number }>('SELECT mode, count(*)::int AS n FROM sessions WHERE user_id = $1 GROUP BY mode ORDER BY n DESC', [user.id]),
    q.query<{ id: string; name: string; created_at: Date; last_used_at: Date | null }>(
      'SELECT id, name, created_at, last_used_at FROM api_tokens WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC',
      [user.id],
    ),
    getSettings(user.id),
  ]);

  const c = counts.rows[0] ?? { projects: 0, sessions: 0 };
  const evidence = evidenceRows.rows.map((r) => r.data);
  const profiles: SkillProfile[] = buildProfiles(evidence).filter((p) => p.qualifyingEvidence > 0 || p.aiAssistedActivity > 0);
  const totalModes = modes.rows.reduce((a, m) => a + m.n, 0);
  const empty = c.sessions === 0 && evidence.length === 0;

  return (
    <div className="mx-auto max-w-6xl space-y-10 px-6 py-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Welcome, {user.name}</h1>
        <p className="mt-1 text-sm text-zinc-400">Data here comes from <code className="font-mono">devforge sync</code>. It is visible only to you.</p>
        <p className="mt-1 text-sm text-zinc-400">
          Model: {settings ? <code className="font-mono text-zinc-200">{settings.provider} / {settings.model}</code> : 'not chosen here (your CLI uses its own config)'} ·{' '}
          <Link href="/settings" className="text-forge-400 underline-offset-4 hover:underline">{settings ? 'Change' : 'Choose a provider and model'}</Link>
        </p>
      </div>

      {empty && (
        <section className="rounded-xl border border-forge-600/40 bg-forge-500/5 p-6">
          <h2 className="font-semibold">Connect your CLI</h2>
          <p className="mt-2 text-sm text-zinc-400">Nothing synced yet.</p>
          <p className="mt-4 text-sm text-zinc-300">1. Install the DevForge CLI (Node.js 18.18+), if you haven&apos;t:</p>
          <pre className="mt-2 overflow-x-auto rounded-md bg-zinc-950 p-4 font-mono text-sm text-zinc-200">{INSTALL_COMMANDS}</pre>
          <p className="mt-4 text-sm text-zinc-300">2. Connect it to this account and upload your progress:</p>
          <pre className="mt-2 overflow-x-auto rounded-md bg-zinc-950 p-4 font-mono text-sm text-zinc-200">{`${loginCommand()}
devforge sync`}</pre>
        </section>
      )}

      <section aria-label="Totals" className="grid gap-4 sm:grid-cols-3">
        {[
          ['Projects', c.projects],
          ['Sessions', c.sessions],
          ['Competency evidence', evidence.filter((e) => e.score !== null && (e.source === 'verification' || e.source === 'independent')).length],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-zinc-800 p-5">
            <p className="text-sm text-zinc-400">{label}</p>
            <p className="mt-1 text-3xl font-semibold tabular-nums">{value}</p>
          </div>
        ))}
      </section>

      <section aria-labelledby="skills">
        <h2 id="skills" className="text-lg font-semibold">Competency profile</h2>
        <p className="mt-1 text-sm text-zinc-500">Only verified answers and independent work count. Fewer than two results is shown as insufficient evidence.</p>
        {profiles.length === 0 ? (
          <p className="mt-4 text-sm text-zinc-400">No skills assessed yet. Run <code className="font-mono">devforge verify</code> after a session.</p>
        ) : (
          <div className="mt-4 overflow-x-auto rounded-xl border border-zinc-800">
            <table className="w-full text-left text-sm">
              <thead className="bg-zinc-900/60 text-zinc-400">
                <tr><th className="px-4 py-2 font-medium">Skill</th><th className="px-4 py-2 font-medium">Level</th><th className="px-4 py-2 font-medium">Confidence</th><th className="px-4 py-2 font-medium">Evidence</th><th className="px-4 py-2 font-medium">Refresh due</th></tr>
              </thead>
              <tbody className="divide-y divide-zinc-800">
                {profiles.map((p) => (
                  <tr key={p.skill} title={p.derivation}>
                    <td className="px-4 py-2">{p.name}</td>
                    <td className={`px-4 py-2 ${BAND_STYLE[p.proficiency] ?? ''}`}>
                      {p.proficiency.replace('_', ' ')}{p.insufficientEvidence && p.proficiency !== 'not_assessed' ? <span className="text-zinc-500"> (insufficient evidence)</span> : null}
                    </td>
                    <td className="px-4 py-2 tabular-nums">{Math.round(p.confidence * 100)}%</td>
                    <td className="px-4 py-2 tabular-nums">{p.qualifyingEvidence} verified · {p.aiAssistedActivity} AI-assisted</td>
                    <td className="px-4 py-2 text-zinc-400">{p.refreshDue ? p.refreshDue.slice(0, 10) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grid gap-10 lg:grid-cols-3">
        <section aria-labelledby="recent" className="lg:col-span-2">
          <h2 id="recent" className="text-lg font-semibold">Recent sessions</h2>
          {recent.rows.length === 0 ? (
            <p className="mt-4 text-sm text-zinc-400">No sessions synced yet.</p>
          ) : (
            <ul className="mt-4 divide-y divide-zinc-800 rounded-xl border border-zinc-800">
              {recent.rows.map((s) => (
                <li key={s.id} className="px-4 py-3">
                  <p className="truncate text-sm text-zinc-100">{s.title || '(untitled)'}</p>
                  <p className="mt-0.5 text-xs text-zinc-500">{s.project ?? 'unknown project'} · {s.kind} · {s.mode} mode, level {s.level} · {when(s.created_at)}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-labelledby="modes">
          <h2 id="modes" className="text-lg font-semibold">Assistance modes used</h2>
          {modes.rows.length === 0 ? (
            <p className="mt-4 text-sm text-zinc-400">—</p>
          ) : (
            <ul className="mt-4 space-y-3">
              {modes.rows.map((m) => (
                <li key={m.mode}>
                  <div className="flex justify-between text-sm"><span>{m.mode}</span><span className="tabular-nums text-zinc-400">{m.n}</span></div>
                  <div className="mt-1 h-2 rounded bg-zinc-800" aria-hidden><div className="h-2 rounded bg-forge-500" style={{ width: `${(100 * m.n) / totalModes}%` }} /></div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section id="devices" aria-labelledby="devices-h">
        <h2 id="devices-h" className="text-lg font-semibold">Connected CLIs</h2>
        {tokens.rows.length === 0 ? (
          <p className="mt-4 text-sm text-zinc-400">None. Run <code className="font-mono">devforge login</code> to connect one.</p>
        ) : (
          <ul className="mt-4 divide-y divide-zinc-800 rounded-xl border border-zinc-800">
            {tokens.rows.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-4 px-4 py-3">
                <div>
                  <p className="text-sm">{t.name}</p>
                  <p className="text-xs text-zinc-500">Connected {when(t.created_at)} · last used {when(t.last_used_at)}</p>
                </div>
                <form action="/account/tokens/revoke" method="post">
                  <input type="hidden" name="id" value={t.id} />
                  <button type="submit" className="rounded-md border border-zinc-700 px-3 py-1 text-sm text-zinc-300 hover:border-red-700 hover:text-red-300">Revoke</button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
