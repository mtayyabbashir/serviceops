'use server';

import { randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { consumeAttempt } from '@/modules/identity/security-events';
import { requirePlatformAdmin } from './context';
import { DEMO_ROSTER } from './demo-roster';

export type DemoAccountResult =
  | { ok: true; key: string; email: string; password: string; mode: 'created' | 'rotated' }
  | { ok: false; key: string; error: string };

export function demoUsersEnabled() {
  return (
    process.env.ALLOW_STAGING_DEMO_USERS === 'true' &&
    process.env.NEXT_PUBLIC_APP_URL === 'https://serviceops-staging.vercel.app'
  );
}

const keySchema = z.enum(DEMO_ROSTER.map((r) => r.key) as [string, ...string[]]);

/**
 * Create or rotate exactly one synthetic staging account with a UNIQUE strong password.
 * Every invocation is gated by platform grant + AAL2 + deployment flag + SQL feature flag.
 * Password returned once to caller; neither audit trail nor app database stores plaintext.
 */
export async function createDemoAccount(raw: unknown): Promise<DemoAccountResult> {
  const parsed = keySchema.safeParse(raw);
  if (!parsed.success) return { ok: false, key: '', error: 'Unknown demo account.' };
  const key = parsed.data;
  const entry = DEMO_ROSTER.find((r) => r.key === key);
  if (!entry) return { ok: false, key, error: 'Unknown demo account.' };
  if (!demoUsersEnabled()) return { ok: false, key, error: 'Demo account generation is disabled.' };

  const viewer = await requirePlatformAdmin('/platform/demo-users');
  const userClient = await createSupabaseServerClient();
  const { data: signedIn } = await userClient.auth.getUser();
  if (!signedIn.user || signedIn.user.id !== viewer.id) return { ok: false, key, error: 'Sign in again.' };
  try {
    if (!(await consumeAttempt(`platform:demo:${viewer.id}`, 30, 3600))) {
      return { ok: false, key, error: 'Too many attempts. Try later.' };
    }
  } catch {
    return { ok: false, key, error: 'Account provisioning temporarily unavailable.' };
  }

  const admin = createSupabaseAdminClient();
  // Each demo account gets its own 144-bit secret. Never use a predictable shared password.
  const password = 'So!' + randomBytes(18).toString('base64url') + '9a';
  const { data: users, error: listError } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (listError) return { ok: false, key, error: 'Could not check existing accounts.' };
  let existing = users.users.find((u) => u.email?.toLowerCase() === entry.email);
  if (existing && existing.app_metadata?.is_demo !== true) {
    return { ok: false, key, error: 'A non-demo account uses that email. No changes were made.' };
  }
  const newAccount = !existing;
  if (newAccount) {
    const { data: created, error } = await admin.auth.admin.createUser({
      email: entry.email,
      password,
      email_confirm: true,
      app_metadata: { is_demo: true, created_via: 'staging_demo_console' },
      user_metadata: { first_name: entry.first, last_name: entry.last },
    });
    if (error || !created.user) {
      return { ok: false, key, error: 'Account creation was rejected by Supabase Auth.' };
    }
    existing = created.user;
  } else {
    const { error } = await admin.auth.admin.updateUserById(existing!.id, { password });
    if (error) return { ok: false, key, error: 'Could not rotate the demo password.' };
  }

  // Only the caller's user-scoped client can assign membership, so database checks
  // platform grant + MFA + tenant + approved role + synthetic user app_metadata.
  const { error: roleError } = await userClient.rpc('platform_assign_demo_user', {
    p_user_id: existing!.id,
    p_tenant_slug: entry.tenant,
    p_role_key: entry.role,
    p_branch_name: entry.branch ?? undefined,
  });
  if (roleError) {
    if (newAccount) await admin.auth.admin.deleteUser(existing!.id);
    return {
      ok: false,
      key,
      error: 'Account created but permission assignment failed; no usable credentials were issued.',
    };
  }
  revalidatePath('/platform/demo-users');
  revalidatePath('/platform/tenants');
  return { ok: true, key, email: entry.email, password, mode: newAccount ? 'created' : 'rotated' };
}
