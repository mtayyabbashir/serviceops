import { requireWorkspace } from '@/modules/tenancy/context';
import { unreadCount } from '@/modules/notifications/repository';

export async function GET(_request: Request, context: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await context.params;
  const w = await requireWorkspace(tenant, '/app/' + tenant + '/notifications');
  const count = await unreadCount(w.tenant.id);
  return Response.json(
    { count },
    { status: count === null ? 503 : 200, headers: { 'Cache-Control': 'private, no-store' } },
  );
}
