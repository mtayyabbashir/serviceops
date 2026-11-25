import 'server-only';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { clientIp, isIp } from '@/modules/identity/request-context';

/**
 * Records a refused access-control change (review m2). The database refusal rolls back its own
 * transaction, so the denial is written separately by trusted server code; `record_audit_event`
 * accepts only `access.*` events with outcome `denied` here. Never throws.
 */
export async function recordAccessDenied(
  action: `access.${string}`,
  userId: string,
  tenantId: string | null,
  metadata: Record<string, string | null>,
): Promise<void> {
  try {
    const ip = await clientIp().catch(() => 'unknown');
    const { error } = await createSupabaseAdminClient().rpc('record_audit_event', {
      p_action: action,
      p_outcome: 'denied',
      p_actor_user_id: userId,
      p_tenant_id: tenantId ?? undefined,
      p_ip: isIp(ip) ? ip : undefined,
      p_metadata: metadata,
    });
    if (error) console.error('audit event not recorded', action, error.code);
  } catch (e) {
    console.error('audit event not recorded', action, e instanceof Error ? e.message : 'unknown');
  }
}
