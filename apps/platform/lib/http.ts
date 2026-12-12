import { NextResponse } from 'next/server';
import { publicUrl } from './config';
import type { CookieSpec } from './auth';

/**
 * CSRF defence for cookie-authenticated form posts: the request must come from our own origin.
 * (The session cookie is also SameSite=Lax.) Bearer-token API routes don't need this.
 */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  // Browsers send the literal "null" for privacy-sensitive contexts (e.g. a no-referrer policy).
  // Then fall back to Sec-Fetch-Site, which page scripts cannot set or forge.
  if (origin && origin !== 'null') return origin === publicUrl().origin;
  return req.headers.get('sec-fetch-site') === 'same-origin';
}

/** Only local absolute paths are accepted as post-login destinations (no open redirects). */
export function safeNext(value: unknown, fallback = '/dashboard'): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return fallback;
  return value;
}

/** 303 redirect to a path on the public origin, optionally setting a cookie. */
export function redirectTo(path: string, cookie?: CookieSpec): NextResponse {
  const res = NextResponse.redirect(new URL(path, publicUrl()), 303);
  if (cookie) res.cookies.set(cookie.name, cookie.value, cookie.options);
  return res;
}

export function forbidden(): NextResponse {
  return new NextResponse('Forbidden: cross-origin form submission.', { status: 403 });
}

export function apiError(status: number, error: string, message: string): NextResponse {
  return NextResponse.json({ error, message }, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function str(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === 'string' ? v : '';
}
