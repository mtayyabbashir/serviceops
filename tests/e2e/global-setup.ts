import { Client } from 'pg';

/**
 * Resets login rate-limit counters (tests sign in many times) and recovery-email timers for the dedicated
 * recovery test accounts on the LOCAL test database before a run.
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
    // D-07 setting back to the local default (a test switches it on temporarily).
    await client.query(
      "update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required'",
    );
    // Supabase sends at most one recovery email per address per minute (recovery_sent_at); clear it for
    // the dedicated recovery test accounts only, so back-to-back local runs stay deterministic.
    await client.query(
      "update auth.users set recovery_sent_at = null where email like 'recovery.%@elmwood.test' or email like 'mfa.%@elmwood.test' or email like 'password.%@elmwood.test'",
    );
    // Dedicated MFA / change-password test accounts start each run without factors and with the seed
    // password (those tests change both).
    await client.query(
      "delete from auth.mfa_factors where user_id in (select id from auth.users where email like 'mfa.%@elmwood.test' or email like 'password.%@elmwood.test')",
    );
    // Platform-console test admins start without an authenticator (the tests enrol one), and the
    // business the FEAT-008 tests suspend starts each run in trial.
    await client.query(
      "delete from auth.mfa_factors where user_id in (select id from auth.users where email like 'platform.%@serviceops.test')",
    );
    await client.query(
      "update public.tenants set status = 'trial', plan = 'starter', updated_at = now() where slug = 'momentum-physio'",
    );
    // Custom roles created by the FEAT-004 tests (names start with "E2E ").
    await client.query(
      "delete from public.roles where tenant_id is not null and name like 'E2E %' and not exists (select 1 from public.membership_roles mr where mr.role_id = roles.id)",
    );
    await client.query(
      "update auth.users set encrypted_password = extensions.crypt('ServiceOps-local-1', extensions.gen_salt('bf')) where email like 'password.%@elmwood.test' or email like 'mfa.%@elmwood.test'",
    );
    // FEAT-006: invitations, accounts and memberships created by the invitation tests. New invitees use
    // e2e.invitee.*@elmwood.test; the dedicated existing accounts (invitee.existing.*@aura.test) lose the
    // Elmwood membership they gained by accepting.
    await client.query(
      "delete from public.memberships where tenant_id = '11111111-1111-4111-8111-111111111111' and user_id in (select id from auth.users where email like 'invitee.existing.%@aura.test')",
    );
    await client.query(
      "delete from public.invitations where email like 'e2e.invitee.%' or email like 'invitee.existing.%'",
    );
    await client.query("delete from auth.users where email like 'e2e.invitee.%@elmwood.test'");
  } finally {
    await client.end().catch(() => {});
  }
}
