import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';
import { normalizeUserCode } from '@/lib/crypto';
import { db } from '@/lib/db';
import { Card, ErrorBanner, submitClass } from '@/components/AuthForm';

export const metadata: Metadata = { title: 'Connect the CLI' };

export default async function DevicePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const code = sp.code ? normalizeUserCode(sp.code) : null;
  const user = await currentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(code ? `/device?code=${code}` : '/device')}`);

  if (sp.result) {
    const approved = sp.result === 'approved';
    return (
      <Card title={approved ? 'CLI connected' : 'Request denied'}>
        <p className="text-sm text-zinc-300">
          {approved ? 'You can close this tab. The terminal will finish signing in within a few seconds.' : 'The CLI was not given access. You can close this tab.'}
        </p>
      </Card>
    );
  }

  const pending = code
    ? (await db().query<{ client_name: string }>(
        "SELECT client_name FROM device_codes WHERE user_code = $1 AND status = 'pending' AND expires_at > now()",
        [code],
      )).rows[0]
    : undefined;

  return (
    <Card title="Connect the DevForge CLI" subtitle={<>Signed in as <span className="text-zinc-200">{user.email}</span></>}>
      <form action="/device/approve" method="post" className="space-y-4">
        <ErrorBanner message={sp.error ? 'That code is invalid or has expired. Run `devforge login` again.' : undefined} />
        <div className="space-y-1.5">
          <label htmlFor="code" className="block text-sm font-medium text-zinc-200">Code shown in your terminal</label>
          <input id="code" name="code" defaultValue={code ?? ''} required autoComplete="off" placeholder="XXXX-XXXX" maxLength={9}
            className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 font-mono text-lg tracking-widest uppercase focus:border-forge-500 focus:outline-none" />
          <p className="text-xs text-zinc-500">Only approve if this matches the code your own terminal printed.</p>
        </div>
        {pending && <p className="text-sm text-zinc-300"><span className="text-zinc-500">Requested by:</span> {pending.client_name}</p>}
        <p className="text-sm text-zinc-400">Approving lets that CLI sync your sessions and competency evidence to this account. You can revoke it from the dashboard.</p>
        <div className="flex gap-3">
          <button type="submit" name="decision" value="approve" className={submitClass}>Approve</button>
          <button type="submit" name="decision" value="deny" className="w-full rounded-md border border-zinc-700 px-4 py-2 text-zinc-200 hover:border-zinc-500">Deny</button>
        </div>
      </form>
    </Card>
  );
}
