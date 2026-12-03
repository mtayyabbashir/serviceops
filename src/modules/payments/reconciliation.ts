'use server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { validDay } from './finance';
import { rupeesToPaisa } from './schema';

const amount = z.string().regex(/^\d{1,9}(\.\d{1,2})?$/);
const schema = z.object({
  tenant: z.string().regex(/^[a-z0-9-]{2,63}$/),
  branchId: z.uuid(),
  day: z.string().refine(validDay),
  opening: amount,
  counted: amount,
  note: z.string().trim().max(250),
});

export async function closeCashDay(value: unknown): Promise<{ ok: boolean; error?: string }> {
  const result = schema.safeParse(value);
  if (!result.success) return { ok: false, error: 'Check all cash count fields.' };
  const v = result.data;
  const workspace = await requireWorkspace(v.tenant, `/app/${v.tenant}/payments`);
  if (!workspace.permissions.has('finance.manage')) return { ok: false, error: 'Access denied.' };
  const db = await createSupabaseServerClient();
  const { error } = await db.rpc('close_cash_day', {
    p_tenant_id: workspace.tenant.id,
    p_branch_id: v.branchId,
    p_business_date: v.day,
    p_opening_paisa: rupeesToPaisa(v.opening),
    p_counted_paisa: rupeesToPaisa(v.counted),
    p_note: v.note,
  });
  if (error)
    return {
      ok: false,
      error:
        error.code === '23505'
          ? 'This day is already closed.'
          : 'Cash count refused. Check date, permissions and variance reason.',
    };
  revalidatePath(`/app/${v.tenant}/payments`);
  return { ok: true };
}
