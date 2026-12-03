'use server';
import { revalidatePath } from 'next/cache';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { inventoryInput } from './schema';

export async function inventoryCommand(input: unknown): Promise<{ ok: boolean; error?: string }> {
  const v = inventoryInput.safeParse(input);
  if (!v.success) return { ok: false, error: 'Check the inventory fields.' };
  const { tenant, branchId, key, payload } = v.data;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/inventory`);
  if (!workspace.permissions.has('inventory.manage')) return { ok: false, error: 'Access denied.' };
  const db = await createSupabaseServerClient();
  const { error } = await db.rpc('inventory_command', {
    p_tenant_id: workspace.tenant.id,
    p_branch_id: branchId,
    p_request_id: key,
    p_payload: payload,
  });
  if (error)
    return {
      ok: false,
      error:
        error.code === '23505'
          ? 'A record with this identifier already exists.'
          : 'Operation refused. Check stock, permissions and order status.',
    };
  revalidatePath(`/app/${tenant}/inventory`);
  return { ok: true };
}
