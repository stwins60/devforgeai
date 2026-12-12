import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';
import { safeNext } from '@/lib/http';
import { Card, ErrorBanner, Field, submitClass } from '@/components/AuthForm';

export const metadata: Metadata = { title: 'Log in' };

const ERRORS: Record<string, string> = {
  invalid: 'Incorrect email or password.',
  rate: 'Too many attempts for this account. Wait 15 minutes and try again.',
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  if (await currentUser()) redirect(next);
  return (
    <Card title="Log in" subtitle={<>New to DevForge? <Link className="text-forge-400 hover:underline" href={`/signup?next=${encodeURIComponent(next)}`}>Create an account</Link></>}>
      <form action="/auth/login" method="post" className="space-y-4">
        <ErrorBanner message={ERRORS[sp.error ?? '']} />
        <input type="hidden" name="next" value={next} />
        <Field label="Email" name="email" type="email" autoComplete="email" maxLength={254} />
        <Field label="Password" name="password" type="password" autoComplete="current-password" maxLength={128} />
        <button type="submit" className={submitClass}>Log in</button>
      </form>
    </Card>
  );
}
