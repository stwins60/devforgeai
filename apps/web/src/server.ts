import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalStore } from '@devforge/core';
import { audit, findProject, insights, overview, SESSION_ID_RE, skills } from './data.js';

export interface DashboardOptions {
  /** Only loopback addresses are accepted. */
  host?: '127.0.0.1' | 'localhost';
  port?: number;
  store?: LocalStore;
  /** Unused today; reserved for "open on this project" deep links. */
  cwd?: string;
  /** Override the static asset directory (tests). */
  staticDir?: string;
  /**
   * Container mode (used only by the Docker entrypoint): listen on all interfaces *inside* the container so
   * Docker can forward to it. The compose file publishes the port on the host's 127.0.0.1 only; the token and
   * Host-header checks still apply, and `publishedPort` is the host-side port browsers will use.
   */
  container?: { publishedPort: number };
}

export interface DashboardHandle {
  /** Base URL including the `#token=` fragment the page reads on load. */
  url: string;
  origin: string;
  token: string;
  port: number;
  close(): Promise<void>;
}

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

/** Static assets are a fixed allow-list: URL paths never touch the filesystem directly (no traversal possible). */
const STATIC: Record<string, { file: string; type: string }> = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
  '/app.css': { file: 'app.css', type: 'text/css; charset=utf-8' },
  '/favicon.svg': { file: 'favicon.svg', type: 'image/svg+xml' },
};

function defaultStaticDir(): string {
  // dist/src/server.js → dist/static
  return join(dirname(fileURLToPath(import.meta.url)), '..', 'static');
}

function send(res: ServerResponse, status: number, body: string | Buffer, type: string, extra: Record<string, string> = {}): void {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), ...extra });
  res.end(body);
}

function json(res: ServerResponse, status: number, data: unknown): void {
  send(res, status, JSON.stringify(data), 'application/json; charset=utf-8');
}

function error(res: ServerResponse, status: number, code: string, message: string): void {
  json(res, status, { error: { code, message } });
}

function tokenMatches(header: string | undefined, token: string): boolean {
  if (!header || !header.startsWith('Bearer ')) return false;
  const a = Buffer.from(header.slice(7));
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function startDashboard(opts: DashboardOptions = {}): Promise<DashboardHandle> {
  const host = opts.host ?? '127.0.0.1';
  if (host !== '127.0.0.1' && host !== 'localhost') throw new Error('The dashboard only binds to loopback (127.0.0.1).');
  const store = opts.store ?? new LocalStore();
  const staticDir = opts.staticDir ?? defaultStaticDir();
  const token = randomBytes(32).toString('base64url');
  let allowedHosts = new Set<string>();

  const handle = (req: IncomingMessage, res: ServerResponse): void => {
    // DNS-rebinding defence: the Host header must name our loopback listener.
    if (!req.headers.host || !allowedHosts.has(req.headers.host.toLowerCase())) {
      return error(res, 403, 'forbidden_host', 'Host not allowed.');
    }
    let path: string;
    try {
      path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    } catch {
      return error(res, 400, 'bad_request', 'Malformed URL.');
    }

    if (!path.startsWith('/api/')) {
      const asset = STATIC[path];
      if (!asset || (req.method !== 'GET' && req.method !== 'HEAD')) return error(res, 404, 'not_found', 'Not found.');
      try {
        return send(res, 200, readFileSync(join(staticDir, asset.file)), asset.type);
      } catch {
        return error(res, 404, 'not_found', 'Asset missing (run the build).');
      }
    }

    if (!tokenMatches(req.headers.authorization, token)) return error(res, 401, 'unauthorized', 'Missing or invalid token.');

    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const parts = path.split('/').filter(Boolean); // ['api', ...]
    const method = req.method ?? 'GET';
    try {
      if (method === 'GET' && path === '/api/overview') return json(res, 200, overview(store));
      if (method === 'GET' && path === '/api/skills') return json(res, 200, skills(store));
      if (method === 'GET' && path === '/api/insights') return json(res, 200, insights(store));
      if (method === 'GET' && path === '/api/audit') {
        const raw = Number(url.searchParams.get('limit') ?? '100');
        const limit = Number.isInteger(raw) && raw > 0 ? Math.min(raw, 1000) : 100;
        return json(res, 200, audit(store, limit));
      }
      if (parts[1] === 'projects' && parts[3] === 'sessions' && (parts.length === 4 || parts.length === 5)) {
        const project = findProject(store, parts[2] ?? '');
        if (!project) return error(res, 404, 'not_found', 'Unknown project.');
        if (parts.length === 4) {
          if (method !== 'GET') return error(res, 405, 'method_not_allowed', 'Method not allowed.');
          const sessions = store.listSessions(project.id);
          return json(res, 200, {
            project: { id: project.id, name: project.name, root: project.root },
            sessions: sessions.map((s) => ({
              id: s.id,
              kind: s.kind,
              mode: s.policy.mode,
              level: s.policy.level,
              title: s.title,
              createdAt: s.createdAt,
              turns: s.messages.length,
              skills: s.skills,
              withheldBlocks: s.events.filter((e) => e.type === 'guard.withheld').reduce((a, e) => a + Number(e.data?.withheldBlocks ?? 0), 0),
            })),
          });
        }
        const sid = parts[4] ?? '';
        if (!SESSION_ID_RE.test(sid)) return error(res, 404, 'not_found', 'Unknown session.');
        if (method === 'GET') {
          const s = store.getSession(project.id, sid);
          return s ? json(res, 200, { session: s }) : error(res, 404, 'not_found', 'Unknown session.');
        }
        if (method === 'DELETE') {
          return store.deleteSession(project.id, sid) ? json(res, 200, { deleted: sid }) : error(res, 404, 'not_found', 'Unknown session.');
        }
        return error(res, 405, 'method_not_allowed', 'Method not allowed.');
      }
      return error(res, 404, 'not_found', 'Unknown endpoint.');
    } catch {
      // Never echo internals (paths, stack traces) to the client.
      return error(res, 500, 'internal', 'Internal error reading local data.');
    }
  };

  const published = opts.container?.publishedPort;
  if (opts.container && !(Number.isInteger(published) && published! >= 1 && published! <= 65535)) {
    throw new Error('Container mode needs a valid published port.');
  }
  const server = createServer(handle);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, opts.container ? '0.0.0.0' : '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const ports = new Set([port, published ?? port]);
  allowedHosts = new Set([...ports].flatMap((p) => [`127.0.0.1:${p}`, `localhost:${p}`]));
  const origin = `http://127.0.0.1:${published ?? port}`;
  return {
    url: `${origin}/#token=${token}`,
    origin,
    token,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}
