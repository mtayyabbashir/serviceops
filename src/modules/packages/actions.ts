'use server';
import { revalidatePath } from 'next/cache';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/modules/tenancy/context';
import { packageInput } from './schema';

export async function packageCommand(input: unknown): Promise<{ ok: boolean; error?: string }> {
  const parsed = packageInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Check required fields and payment confirmation.' };
  const { tenant, key, payload } = parsed.data;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/packages`);
  if (!workspace.permissions.has('package.manage') && !workspace.permissions.has('package.sell')) {
    return { ok: false, error: 'Access denied.' };
  }
  const db = await createSupabaseServerClient();
  const { error } = await db.rpc('package_command', {
    p_tenant_id: workspace.tenant.id,
    p_request_id: key,
    p_payload: payload,
  });
  if (error) {
    const messages: Record<string, string> = {
      stale_plan: 'The plan changed. Refresh and verify the latest terms.',
      package_not_eligible: 'The appointment is not eligible for this package.',
      invoice_already_paid_or_reserved: 'This appointment has a payment or existing allocation.',
      reserved_sessions_exist: 'Resolve reserved appointments first.',
      unused_package_refund_only: 'Only completely unused purchases may be refunded.',
      forbidden: 'You do not have the required permissions.',
      invalid_package_transition: 'This status change is unavailable.',
      invalid_renewal: 'This membership cannot be renewed.',
    };
    return {
      ok: false,
      error: messages[error.message] ?? 'Operation refused. Check details and permissions.',
    };
  }
  for (const page of ['packages', 'appointments', 'frontdesk', 'payments'])
    revalidatePath(`/app/${tenant}/${page}`);
  return { ok: true };
}
