import 'server-only';
import type { createSupabaseServerClient } from '@/lib/supabase/server';
import { actionsMatchingLabel, categoryPrefixes } from './labels';
import type { AuditEventRow } from './present';
import { PAGE_SIZE, type AuditFilters } from './schema';

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/** RPC arguments shared by the list and the export (user-scoped client: RLS / in-function checks). */
export function filterArgs(tenantId: string, f: AuditFilters) {
  const isMember = f.actor && f.actor !== 'system' && f.actor !== 'platform';
  return {
    p_tenant_id: tenantId,
    ...(f.from ? { p_from: f.from } : {}),
    ...(f.to ? { p_to: f.to } : {}),
    ...(f.category ? { p_action_prefixes: categoryPrefixes(f.category) } : {}),
    ...(f.outcome ? { p_outcome: f.outcome } : {}),
    ...(f.actor === 'system' ? { p_actor_type: 'system' } : {}),
    ...(f.actor === 'platform' ? { p_actor_type: 'platform_admin' } : {}),
    ...(isMember ? { p_actor_user_id: f.actor } : {}),
    ...(f.q ? { p_query: f.q, p_query_actions: actionsMatchingLabel(f.q) } : {}),
  };
}

export interface AuditPage {
  rows: AuditEventRow[];
  /** Cursor for older events (id of the last row), when there are more. */
  olderCursor: number | null;
  /** Cursor for newer events (id of the first row), when this is not the newest page. */
  newerCursor: number | null;
}

/** Keyset page of PAGE_SIZE events, newest first. */
export async function searchAuditEvents(
  supabase: Client,
  tenantId: string,
  filters: AuditFilters,
  page: { before?: number; after?: number },
): Promise<AuditPage> {
  const after = page.before ? undefined : page.after;
  const { data, error } = await supabase.rpc('audit_events_search', {
    ...filterArgs(tenantId, filters),
    ...(page.before ? { p_before_id: page.before } : {}),
    ...(after ? { p_after_id: after } : {}),
    p_limit: PAGE_SIZE + 1,
  });
  if (error) throw new Error(`audit_events_search failed: ${error.code}`);
  const fetched = (data ?? []) as AuditEventRow[];
  const hasExtra = fetched.length > PAGE_SIZE;
  const slice = fetched.slice(0, PAGE_SIZE);
  // Rows after a cursor come oldest-first; show newest-first.
  const rows = after ? slice.reverse() : slice;
  const first = rows[0]?.id ?? null;
  const last = rows[rows.length - 1]?.id ?? null;
  return {
    rows,
    olderCursor: after ? (rows.length ? last : null) : hasExtra ? last : null,
    newerCursor: after ? (hasExtra ? first : null) : page.before ? first : null,
  };
}

/** Display names for actor ids (members or former members of this tenant only). */
export async function actorNames(
  supabase: Client,
  tenantId: string,
  userIds?: readonly string[],
): Promise<Map<string, string>> {
  if (userIds && userIds.length === 0) return new Map();
  const { data, error } = await supabase.rpc('audit_actor_names', {
    p_tenant_id: tenantId,
    ...(userIds ? { p_user_ids: [...userIds] } : {}),
  });
  if (error) throw new Error(`audit_actor_names failed: ${error.code}`);
  return new Map((data ?? []).map((r) => [r.user_id, r.display_name]));
}

/**
 * Names of customer-portal accounts among the given actors ("Sara Khan (online customer)", or
 * "Online customer" without customer.view), so things customers did themselves aren't shown as
 * "Former member". Only for the ids passed (the actors on the current page).
 */
export async function customerActorNames(
  supabase: Client,
  tenantId: string,
  userIds: readonly string[],
): Promise<Map<string, string>> {
  const ids = [...new Set(userIds)];
  const out = new Map<string, string>();
  // The function answers at most 1000 ids per call; a large export can have more distinct actors.
  for (let i = 0; i < ids.length; i += 1000) {
    const { data, error } = await supabase.rpc('audit_customer_actor_names', {
      p_tenant_id: tenantId,
      p_user_ids: ids.slice(i, i + 1000),
    });
    if (error) throw new Error(`audit_customer_actor_names failed: ${error.code}`);
    for (const r of data ?? []) out.set(r.user_id, r.display_name);
  }
  return out;
}
