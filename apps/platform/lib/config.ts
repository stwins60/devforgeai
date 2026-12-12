/** Public origin users reach the app on. Used for redirects, origin (CSRF) checks and the Secure cookie flag. */
export function publicUrl(): URL {
  const raw = process.env.DEVFORGE_PUBLIC_URL ?? 'http://localhost:3000';
  const url = new URL(raw);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('DEVFORGE_PUBLIC_URL must use https unless it is localhost.');
  }
  return url;
}

export const SESSION_COOKIE = 'devforge_session';
export const SESSION_TTL_DAYS = 30;
export const DEVICE_CODE_TTL_SECONDS = 600;
export const DEVICE_POLL_INTERVAL_SECONDS = 3;
