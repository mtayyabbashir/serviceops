import 'server-only';
import { parseServerEnv } from '@/lib/env/server';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { supabasePublicConfig } from '@/lib/supabase/config';
import type { AcceptResult, AccountState, InvitationState } from './acceptance';
import { hashInvitationToken } from './token';

/**
 * Trusted-server invitation operations. They use the PRIVILEGED client (docs/PERMISSIONS.md "Privileged
 * operations": invitation acceptance) because the person accepting may not have an account or a session
 * yet. The token is hashed here; only the hash reaches the database.
 */

export interface InvitationPreview {
  state: InvitationState;
  invitationId: string | null;
  tenantName: string | null;
  tenantSlug: string | null;
  roleName: string | null;
  branchName: string | null;
  inviterName: string | null;
  email: string | null;
  expiresAt: string | null;
  accountState: AccountState | null;
}

const STATES: readonly InvitationState[] = ['pending', 'expired', 'revoked', 'accepted', 'invalid'];
const ACCOUNT_STATES: readonly AccountState[] = ['none', 'needs_setup', 'existing'];

export async function previewInvitation(token: string): Promise<InvitationPreview> {
  const { data, error } = await createSupabaseAdminClient().rpc('invitation_preview', {
    p_token_hash: hashInvitationToken(token),
  });
  if (error) throw new Error(`invitation_preview failed: ${error.code ?? 'unknown'}`);
  const row = data?.[0];
  const state = STATES.find((s) => s === row?.state) ?? 'invalid';
  return {
    state,
    invitationId: row?.invitation_id ?? null,
    tenantName: row?.tenant_name ?? null,
    tenantSlug: row?.tenant_slug ?? null,
    roleName: row?.role_name ?? null,
    branchName: row?.branch_name ?? null,
    inviterName: row?.inviter_name ?? null,
    email: row?.email ?? null,
    expiresAt: row?.expires_at ?? null,
    accountState: ACCOUNT_STATES.find((s) => s === row?.account_state) ?? null,
  };
}

export async function acceptInvitationAs(
  token: string,
  userId: string,
): Promise<{ result: AcceptResult; tenantSlug: string | null }> {
  const { data, error } = await createSupabaseAdminClient().rpc('accept_invitation', {
    p_token_hash: hashInvitationToken(token),
    p_user_id: userId,
  });
  if (error) throw new Error(`accept_invitation failed: ${error.code ?? 'unknown'}`);
  const row = data?.[0];
  return { result: (row?.result ?? 'invalid') as AcceptResult, tenantSlug: row?.tenant_slug ?? null };
}

/** Marks pending invitations past their expiry as expired (run by the daily job). */
export async function expireInvitations(): Promise<number> {
  const { data, error } = await createSupabaseAdminClient().rpc('expire_invitations');
  if (error) throw new Error(`expire_invitations failed: ${error.code ?? 'unknown'}`);
  return data ?? 0;
}

/** Origin the invitation link points to (scheme + host + port of NEXT_PUBLIC_APP_URL). */
export function invitationLinkOrigin(): string {
  return new URL(supabasePublicConfig().NEXT_PUBLIC_APP_URL).origin;
}

export function invitationTtlHours(): number {
  return parseServerEnv(process.env).INVITATION_TTL_HOURS;
}
