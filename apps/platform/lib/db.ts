import pg from 'pg';

const g = globalThis as typeof globalThis & { __devforgePool?: pg.Pool };

/** Shared connection pool. DATABASE_URL comes from the environment only (never from config files). */
export function db(): pg.Pool {
  if (!g.__devforgePool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is not set.');
    g.__devforgePool = new pg.Pool({ connectionString, max: 10 });
  }
  return g.__devforgePool;
}
