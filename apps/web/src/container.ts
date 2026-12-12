/**
 * Docker entrypoint for the dashboard (see docker-compose.yml). Not used by `devforge dashboard`.
 *
 * Listens on DEVFORGE_DASHBOARD_LISTEN_PORT inside the container; DEVFORGE_DASHBOARD_PORT is the port the
 * compose file publishes on the host's 127.0.0.1. Data comes from DEVFORGE_HOME (a bind mount of ~/.devforge).
 */
import { LocalStore } from '@devforge/core';
import { startDashboard } from './server.js';

function port(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    process.stderr.write(`Invalid ${name}="${raw}".\n`);
    process.exit(2);
  }
  return n;
}

const listen = port('DEVFORGE_DASHBOARD_LISTEN_PORT', 4777);
const published = port('DEVFORGE_DASHBOARD_PORT', listen);

const handle = await startDashboard({ port: listen, store: new LocalStore(), container: { publishedPort: published } });
process.stdout.write(
  `DevForge dashboard: http://localhost:${published}/#token=${handle.token}\n` +
    'The #token part is the access key (new on every start); do not share it.\n',
);

const stop = (): void => {
  void handle.close().then(() => process.exit(0));
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
