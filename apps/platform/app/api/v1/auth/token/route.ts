import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { randomToken, sha256 } from '@/lib/crypto';
import { DEVICE_POLL_INTERVAL_SECONDS } from '@/lib/config';
import { apiError } from '@/lib/http';

interface Row {
  status: 'pending' | 'approved' | 'denied';
  user_id: string | null;
  client_name: string;
  expired: boolean;
  too_fast: boolean;
}

/** RFC 8628 §3.4–3.5: the CLI polls here until the user approves or denies in the browser. */
export async function POST(req: Request) {
  let deviceCode: unknown;
  try {
    deviceCode = ((await req.json()) as { deviceCode?: unknown }).deviceCode;
  } catch {
    return apiError(400, 'invalid_request', 'JSON body with deviceCode required.');
  }
  if (typeof deviceCode !== 'string' || deviceCode.length > 100) return apiError(400, 'invalid_request', 'deviceCode required.');
  const hash = sha256(deviceCode);

  const client = await db().connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<Row>(
      `SELECT status, user_id, client_name, expires_at <= now() AS expired,
              coalesce(last_polled_at > now() - make_interval(secs => $2), false) AS too_fast
       FROM device_codes WHERE device_code_hash = $1 FOR UPDATE`,
      [hash, DEVICE_POLL_INTERVAL_SECONDS - 1],
    );
    const row = rows[0];
    if (!row || row.expired) {
      await client.query('COMMIT');
      return apiError(400, 'expired_token', 'This login code has expired. Run `devforge login` again.');
    }
    if (row.status === 'denied') {
      await client.query('DELETE FROM device_codes WHERE device_code_hash = $1', [hash]);
      await client.query('COMMIT');
      return apiError(400, 'access_denied', 'The login request was denied in the browser.');
    }
    if (row.status === 'pending') {
      await client.query('UPDATE device_codes SET last_polled_at = now() WHERE device_code_hash = $1', [hash]);
      await client.query('COMMIT');
      return row.too_fast
        ? apiError(400, 'slow_down', 'Polling too fast.')
        : apiError(400, 'authorization_pending', 'Waiting for approval in the browser.');
    }
    // Approved: issue a CLI token exactly once.
    const token = `dfp_${randomToken()}`;
    await client.query('INSERT INTO api_tokens (user_id, token_hash, name) VALUES ($1, $2, $3)', [row.user_id, sha256(token), row.client_name]);
    await client.query('DELETE FROM device_codes WHERE device_code_hash = $1', [hash]);
    const user = (await client.query<{ email: string; name: string }>('SELECT email, name FROM users WHERE id = $1', [row.user_id])).rows[0];
    await client.query('COMMIT');
    return NextResponse.json({ accessToken: token, tokenType: 'Bearer', user }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
