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

/** Opens a dedicated connection to the LOCAL test database (for tests that need two sessions). */
export async function localClient(): Promise<Client> {
  const url = process.env.E2E_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
  if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname))
    throw new Error('E2E_DB_URL must be local');
  const client = new Client({ connectionString: url });
  await client.connect();
  return client;
}

export async function activeSessionCount(email: string) {
  const rows = await queryLocal<{ n: string }>(
    'select count(*)::text as n from auth.sessions s join auth.users u on u.id = s.user_id where u.email = $1',
    [email],
  );
  return Number(rows[0]?.n ?? 0);
}

/** Restores a dedicated test account (local DB only): seed password, no MFA factors, recovery timer cleared. */
export async function resetTestAccount(email: string) {
  if (!/^(mfa|password|recovery)\.[a-z.]+@elmwood\.test$/.test(email))
    throw new Error('only dedicated test accounts can be reset');
  await queryLocal(
    'delete from auth.mfa_factors where user_id = (select id from auth.users where email = $1)',
    [email],
  );
  await queryLocal(
    "update auth.users set encrypted_password = extensions.crypt('ServiceOps-local-1', extensions.gen_salt('bf')), recovery_sent_at = null where email = $1",
    [email],
  );
}
