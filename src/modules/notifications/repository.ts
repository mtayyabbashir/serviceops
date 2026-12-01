import 'server-only';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export async function unreadCount(tenantId: string): Promise<number | null> {
  const db = await createSupabaseServerClient();
  const { data, error } = await db.rpc('notification_unread', { p_tenant_id: tenantId });
  return error ? null : Number(data ?? 0);
}
