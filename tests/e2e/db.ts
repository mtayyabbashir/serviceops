import { Client } from 'pg';

/** Runs a read-only query against the LOCAL test database (refuses non-local hosts). */
export async function queryLocal<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const url = process.env.E2E_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
  if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname))
    throw new Error('E2E_DB_URL must be local');
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query(sql, params)).rows as T[];
  } finally {
    await client.end();
  }
}

export async function activeSessionCount(email: string) {
  const rows = await queryLocal<{ n: string }>(
    'select count(*)::text as n from auth.sessions s join auth.users u on u.id = s.user_id where u.email = $1',
    [email],
  );
  return Number(rows[0]?.n ?? 0);
}
