import { cookies } from 'next/headers';
import { clearedCookie, destroySession } from '@/lib/auth';
import { SESSION_COOKIE } from '@/lib/config';
import { forbidden, redirectTo, sameOrigin } from '@/lib/http';

export async function POST(req: Request) {
  if (!sameOrigin(req)) return forbidden();
  await destroySession((await cookies()).get(SESSION_COOKIE)?.value);
  return redirectTo('/?signed_out=1', clearedCookie());
}
