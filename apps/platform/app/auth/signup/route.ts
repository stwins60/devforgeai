import { db } from '@/lib/db';
import { createSession } from '@/lib/auth';
import { hashPassword } from '@/lib/crypto';
import { forbidden, redirectTo, safeNext, sameOrigin, str } from '@/lib/http';
import { rateLimit } from '@/lib/rate-limit';
import { signupSchema } from '@/lib/validation';

export async function POST(req: Request) {
  if (!sameOrigin(req)) return forbidden();
  const form = await req.formData();
  const next = safeNext(str(form, 'next'));
  const back = (error: string) => redirectTo(`/signup?error=${error}&next=${encodeURIComponent(next)}`);

  const parsed = signupSchema.safeParse({ name: str(form, 'name'), email: str(form, 'email'), password: str(form, 'password') });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = String(issue?.path[0] ?? '');
    return back(field === 'password' ? (issue?.message === 'too_long' ? 'password_long' : 'password_short') : field === 'email' ? 'email' : 'name');
  }
  if (str(form, 'password') !== str(form, 'confirm')) return back('mismatch');
  if (!rateLimit('signup', 30, 60 * 60_000)) return back('rate');

  const { name, email, password } = parsed.data;
  const hash = await hashPassword(password);
  const { rows } = await db().query<{ id: string }>(
    'INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) ON CONFLICT (email) DO NOTHING RETURNING id',
    [email, name, hash],
  );
  if (!rows[0]) return back('exists');
  return redirectTo(next, await createSession(rows[0].id));
}
