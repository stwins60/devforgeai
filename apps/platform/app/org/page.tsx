import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ErrorBanner } from '@/components/AuthForm';
import { currentUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { isAdmin, K_MIN, membership, orgInsights } from '@/lib/orgs';

export const metadata: Metadata = { title: 'Organisation' };

const ERRORS: Record<string, string> = {
  already_member: 'You already belong to an organisation. Leave it first.',
  name: 'Enter a name of 1–100 characters.',
  invite: 'That invite code is invalid, expired or used up.',
  rate_limited: 'Too many attempts. Try again in a few minutes.',
  not_member: 'You are not in an organisation.',
  not_admin: 'Only organisation owners and admins can do that.',
  not_owner: 'Only the owner can do that.',
  owner_leave: 'The owner cannot leave. Delete the organisation instead.',
  confirm: 'Type the organisation name exactly to delete it.',
  remove: 'That member cannot be removed.',
  policy: 'The policy is invalid.',
};

const box = 'rounded-xl border border-zinc-800 p-6';
const input = 'w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-forge-500 focus:outline-none';
const btn = 'rounded-md bg-forge-500 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-forge-400';
const btnQuiet = 'rounded-md border border-zinc-700 px-3 py-1.5 text-sm text-zinc-200 hover:border-zinc-500';

const SHARE_LABEL = 'Include my verified skill results in my organisation’s anonymous aggregates (shown only when at least 3 people contribute; never per person).';

export default async function OrgPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [user, sp] = await Promise.all([currentUser(), searchParams]);
  if (!user) redirect('/login?next=/org');
  const m = await membership(user.id);
  const error = sp.error ? `${ERRORS[sp.error] ?? 'Something went wrong.'}${sp.error === 'policy' && sp.detail ? ` ${sp.detail}` : ''}` : undefined;
  const notice = sp.created ? 'Organisation created.' : sp.joined ? 'You joined the organisation. Run devforge sync to apply its policy.' : sp.policy_saved ? 'Policy saved. Members get it on their next devforge sync.' : sp.share_saved ? 'Sharing preference saved.' : sp.left ? 'You left the organisation. Your next devforge sync removes its policy.' : sp.deleted ? 'Organisation deleted.' : sp.removed ? 'Member removed.' : undefined;

  if (!m) {
    return (
      <div className="mx-auto max-w-3xl space-y-8 px-6 py-10">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Organisation</h1>
          <p className="mt-1 text-sm text-zinc-400">Share one assistance policy across a team. Your own sessions and answers stay private; only opt-in, anonymous aggregates are visible to admins.</p>
        </div>
        {error && <ErrorBanner message={error} />}
        {notice && <p role="status" className="rounded-md border border-forge-600/40 bg-forge-500/10 px-3 py-2 text-sm">{notice}</p>}
        <section className={box}>
          <h2 className="font-semibold">Create an organisation</h2>
          <form action="/org/create" method="post" className="mt-4 space-y-3">
            <label className="block text-sm">Name<input name="name" required maxLength={100} className={`${input} mt-1`} /></label>
            <label className="flex items-start gap-2 text-sm text-zinc-300"><input type="checkbox" name="share" className="mt-1" />{SHARE_LABEL}</label>
            <button type="submit" className={btn}>Create</button>
          </form>
        </section>
        <section className={box}>
          <h2 className="font-semibold">Join with an invite code</h2>
          <form action="/org/join" method="post" className="mt-4 space-y-3">
            <label className="block text-sm">Invite code<input name="code" required placeholder="dfi_…" autoComplete="off" className={`${input} mt-1 font-mono`} /></label>
            <label className="flex items-start gap-2 text-sm text-zinc-300"><input type="checkbox" name="share" className="mt-1" />{SHARE_LABEL}</label>
            <button type="submit" className={btn}>Join</button>
          </form>
        </section>
      </div>
    );
  }

  const admin = isAdmin(m);
  const [members, insights] = await Promise.all([
    db().query<{ id: string; name: string; email: string; role: string; share_insights: boolean }>(
      `SELECT u.id, u.name, u.email, m.role, m.share_insights FROM org_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = $1 ORDER BY m.role, u.name`,
      [m.orgId],
    ),
    admin ? orgInsights(m.orgId) : Promise.resolve(null),
  ]);

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-6 py-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{m.name}</h1>
        <p className="mt-1 text-sm text-zinc-400">You are {m.role === 'owner' ? 'the owner' : `a${m.role === 'admin' ? 'n admin' : ' member'}`} · {members.rows.length} member(s)</p>
      </div>
      {error && <ErrorBanner message={error} />}
      {notice && <p role="status" className="rounded-md border border-forge-600/40 bg-forge-500/10 px-3 py-2 text-sm">{notice}</p>}
      {sp.invite && admin && (
        <section className="rounded-xl border border-forge-600/40 bg-forge-500/5 p-6">
          <h2 className="font-semibold">Invite code (shown once)</h2>
          <p className="mt-1 text-sm text-zinc-400">Valid for 7 days or 25 joins. Share it privately; anyone with it can join.</p>
          <pre className="mt-3 overflow-x-auto rounded-md bg-zinc-950 p-3 font-mono text-sm">{sp.invite}</pre>
        </section>
      )}

      <section className={box} aria-labelledby="policy">
        <h2 id="policy" className="font-semibold">Assistance policy</h2>
        <p className="mt-1 text-sm text-zinc-400">
          Members&apos; CLIs download this on <code className="font-mono">devforge sync</code>, check it again and merge it with any local policy, strictest value wins. It can only tighten what DevForge allows.
          {m.policyUpdatedAt ? ` Last updated ${m.policyUpdatedAt.slice(0, 16).replace('T', ' ')} UTC.` : ''}
        </p>
        {admin ? (
          <form action="/org/policy" method="post" className="mt-4 space-y-3">
            <textarea name="policy" rows={10} defaultValue={m.policyText} spellCheck={false} className={`${input} font-mono`} aria-label="Policy (YAML)" />
            <p className="text-xs text-zinc-500">Keys: max_assistance_level (0–6), forbidden_modes, allowed_providers, shell_execution, file_write (deny | approval_required | allow), denied_commands, additional_sensitive_patterns, secret_detection_required, telemetry_allowed.</p>
            <button type="submit" className={btn}>Save policy</button>
          </form>
        ) : (
          <pre className="mt-4 overflow-x-auto rounded-md bg-zinc-950 p-4 font-mono text-sm">{m.policyText}</pre>
        )}
      </section>

      <section className={box} aria-labelledby="sharing">
        <h2 id="sharing" className="font-semibold">Your sharing</h2>
        <form action="/org/share" method="post" className="mt-3 space-y-3">
          <label className="flex items-start gap-2 text-sm text-zinc-300"><input type="checkbox" name="share" defaultChecked={m.shareInsights} className="mt-1" />{SHARE_LABEL}</label>
          <button type="submit" className={btnQuiet}>Save</button>
        </form>
      </section>

      {admin && insights && (
        <section className={box} aria-labelledby="insights">
          <h2 id="insights" className="font-semibold">Team insights</h2>
          <p className="mt-1 text-sm text-zinc-400">
            {insights.sharing} of {insights.members} member(s) share anonymous aggregates. A skill appears only when at least {K_MIN} people contribute to it; nothing is shown per person.
          </p>
          {insights.skills.length === 0 ? (
            <p className="mt-4 text-sm text-zinc-400">Not enough shared data yet{insights.hiddenSkills ? ` (${insights.hiddenSkills} skill(s) have fewer than ${K_MIN} contributors)` : ''}.</p>
          ) : (
            <div className="mt-4 overflow-x-auto rounded-xl border border-zinc-800">
              <table className="w-full text-left text-sm">
                <thead className="bg-zinc-900/60 text-zinc-400"><tr><th className="px-4 py-2 font-medium">Skill</th><th className="px-4 py-2 font-medium">People</th><th className="px-4 py-2 font-medium">Levels</th></tr></thead>
                <tbody className="divide-y divide-zinc-800">
                  {insights.skills.map((s) => (
                    <tr key={s.skill}><td className="px-4 py-2">{s.name}</td><td className="px-4 py-2 tabular-nums">{s.contributors}</td><td className="px-4 py-2 text-zinc-300">{Object.entries(s.bands).map(([b, n]) => `${b} ${n}`).join(' · ')}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {insights.modes && <p className="mt-4 text-sm text-zinc-400">Sessions by mode: {insights.modes.map((x) => `${x.mode} ${Math.round(x.share * 100)}%`).join(' · ')}</p>}
        </section>
      )}

      <section className={box} aria-labelledby="members">
        <h2 id="members" className="font-semibold">Members</h2>
        {admin ? (
          <>
            <ul className="mt-3 divide-y divide-zinc-800 text-sm">
              {members.rows.map((u) => (
                <li key={u.id} className="flex items-center justify-between gap-3 py-2">
                  <span>{u.name} <span className="text-zinc-500">{u.email} · {u.role}{u.share_insights ? ' · shares aggregates' : ''}</span></span>
                  {u.role !== 'owner' && u.id !== user.id && (
                    <form action="/org/remove" method="post"><input type="hidden" name="userId" value={u.id} /><button type="submit" className={btnQuiet}>Remove</button></form>
                  )}
                </li>
              ))}
            </ul>
            <form action="/org/invite" method="post" className="mt-4"><button type="submit" className={btn}>Create invite code</button></form>
          </>
        ) : (
          <p className="mt-2 text-sm text-zinc-400">{members.rows.length} member(s). Admins can see names; nobody can see your sessions or answers.</p>
        )}
      </section>

      <section className="rounded-xl border border-red-900/50 p-6">
        {m.role === 'owner' ? (
          <form action="/org/delete" method="post" className="space-y-3">
            <h2 className="font-semibold">Delete organisation</h2>
            <p className="text-sm text-zinc-400">Removes the organisation, its policy and invites. Members keep their own data.</p>
            <input name="confirm" placeholder={`Type “${m.name}” to confirm`} className={input} />
            <button type="submit" className="rounded-md border border-red-800 px-3 py-1.5 text-sm text-red-300 hover:border-red-600">Delete</button>
          </form>
        ) : (
          <form action="/org/leave" method="post" className="flex items-center justify-between gap-3">
            <p className="text-sm text-zinc-400">Leave {m.name}. Your next <code className="font-mono">devforge sync</code> removes its policy from your machine.</p>
            <button type="submit" className="rounded-md border border-red-800 px-3 py-1.5 text-sm text-red-300 hover:border-red-600">Leave</button>
          </form>
        )}
      </section>
    </div>
  );
}
