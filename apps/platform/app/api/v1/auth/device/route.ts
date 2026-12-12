import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { randomToken, sha256, userCode } from '@/lib/crypto';
import { DEVICE_CODE_TTL_SECONDS, DEVICE_POLL_INTERVAL_SECONDS, publicUrl } from '@/lib/config';
import { apiError } from '@/lib/http';
import { rateLimit } from '@/lib/rate-limit';

/** RFC 8628 §3.1–3.2: start a device login for the CLI. */
export async function POST(req: Request) {
  if (!rateLimit('device', 60, 60_000)) return apiError(429, 'slow_down', 'Too many login attempts; try again shortly.');
  let clientName = 'DevForge CLI';
  try {
    const body = (await req.json()) as { clientName?: unknown };
    if (typeof body.clientName === 'string' && body.clientName.trim()) clientName = body.clientName.trim().slice(0, 80);
  } catch {
    /* body is optional */
  }
  const deviceCode = randomToken();
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = userCode();
    const { rowCount } = await db().query(
      `INSERT INTO device_codes (device_code_hash, user_code, client_name, expires_at)
       VALUES ($1, $2, $3, now() + make_interval(secs => $4)) ON CONFLICT (user_code) DO NOTHING`,
      [sha256(deviceCode), code, clientName, DEVICE_CODE_TTL_SECONDS],
    );
    if (!rowCount) continue;
    await db().query("DELETE FROM device_codes WHERE expires_at < now() - interval '1 hour'");
    const verificationUri = new URL('/device', publicUrl()).toString();
    return NextResponse.json(
      {
        deviceCode,
        userCode: code,
        verificationUri,
        verificationUriComplete: `${verificationUri}?code=${code}`,
        expiresIn: DEVICE_CODE_TTL_SECONDS,
        interval: DEVICE_POLL_INTERVAL_SECONDS,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }
  return apiError(503, 'unavailable', 'Could not allocate a login code.');
}
