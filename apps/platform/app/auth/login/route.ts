import { db } from '@/lib/db';
import { createSession } from '@/lib/auth';
import { dummyHash, verifyPassword } from '@/lib/crypto';
import { forbidden, redirectTo, safeNext, sameOrigin, str } from '@/lib/http';
import { rateLimit, resetLimit } from '@/lib/rate-limit';
import { loginSchema } from '@/lib/validation';

export async function POST(req: Request) {
  if (!sameOrigin(req)) return forbidden();
  const form = await req.formData();
  const next = safeNext(str(form, 'next'));
  const back = (error: string) => redirectTo(`/login?error=${error}&next=${encodeURIComponent(next)}`);

  const parsed = loginSchema.safeParse({ email: str(form, 'email'), password: str(form, 'password') });
  if (!parsed.success) return back('invalid');
  const { email, password } = parsed.data;

  // Per-account throttle against password guessing (10 attempts / 15 min).
  const key = `login:${email}`;
  if (!rateLimit(key, 10, 15 * 60_000)) return back('rate');

  const { rows } = await db().query<{ id: string; password_hash: string }>('SELECT id, password_hash FROM users WHERE email = $1', [email]);
  const user = rows[0];
  // Always run one scrypt so unknown emails and wrong passwords take the same time.
  const ok = await verifyPassword(password, user?.password_hash ?? (await dummyHash()));
  if (!user || !ok) return back('invalid');

  resetLimit(key);
  return redirectTo(next, await createSession(user.id));
}
