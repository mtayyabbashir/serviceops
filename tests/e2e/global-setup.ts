import { Client } from 'pg';

/**
 * Resets login rate-limit counters on the LOCAL test database before a run (tests sign in many times).
 * Refuses anything that is not a local Postgres. Skips when no local DB URL is configured.
 */
export default async function globalSetup() {
  const url = process.env.E2E_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
  const host = new URL(url).hostname;
  if (!['127.0.0.1', 'localhost'].includes(host))
    throw new Error(`E2E_DB_URL must point to a local database, got ${host}`);
  const client = new Client({ connectionString: url });
  try {
    await client.connect();
    await client.query('delete from private.rate_limits');
  } finally {
    await client.end().catch(() => {});
  }
}
