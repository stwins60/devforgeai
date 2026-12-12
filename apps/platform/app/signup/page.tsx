import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';
import { safeNext } from '@/lib/http';
import { Card, ErrorBanner, Field, submitClass } from '@/components/AuthForm';

export const metadata: Metadata = { title: 'Sign up' };

const ERRORS: Record<string, string> = {
  name: 'Enter your name (up to 80 characters).',
  email: 'Enter a valid email address.',
  password_short: 'Use a password of at least 10 characters.',
  password_long: 'Passwords can be at most 128 characters.',
  mismatch: 'The passwords do not match.',
  exists: 'An account with this email already exists. Log in instead.',
  rate: 'Too many sign-ups right now. Try again later.',
};

export default async function SignupPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  if (await currentUser()) redirect(next);
  return (
    <Card title="Create your account" subtitle={<>Already have one? <Link className="text-forge-400 hover:underline" href={`/login?next=${encodeURIComponent(next)}`}>Log in</Link></>}>
      <form action="/auth/signup" method="post" className="space-y-4">
        <ErrorBanner message={ERRORS[sp.error ?? '']} />
        <input type="hidden" name="next" value={next} />
        <Field label="Name" name="name" autoComplete="name" maxLength={80} />
        <Field label="Email" name="email" type="email" autoComplete="email" maxLength={254} />
        <Field label="Password" name="password" type="password" autoComplete="new-password" minLength={10} maxLength={128} hint="At least 10 characters. A passphrase works well." />
        <Field label="Confirm password" name="confirm" type="password" autoComplete="new-password" minLength={10} maxLength={128} />
        <button type="submit" className={submitClass}>Create account</button>
        <p className="text-xs text-zinc-500">Nothing is shared with your organisation unless you choose to share it.</p>
      </form>
    </Card>
  );
}
