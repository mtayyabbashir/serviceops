import { z } from 'zod';
import { consumeAttempt } from '@/modules/identity/security-events';
import { clientIp } from '@/modules/identity/request-context';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { parseToken } from '@/modules/integrations/credentials';
import { readResponse } from '@/modules/integrations/schema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const resources = {
  branches: 'branches.read',
  services: 'services.read',
  appointments: 'appointments.read',
} as const;

export async function GET(request: Request, { params }: { params: Promise<{ resource: string }> }) {
  const { resource } = await params;
  if (!Object.hasOwn(resources, resource))
    return Response.json({ error: 'not_found' }, { status: 404, headers });
  if (process.env.INTEGRATION_API_ENABLED !== 'true')
    return Response.json({ error: 'unavailable' }, { status: 503, headers });
  const key = parseToken(request.headers.get('authorization'));
  if (!key) return Response.json({ error: 'unauthorized' }, { status: 401, headers });
  const q = new URL(request.url).searchParams;
  const parsed = z
    .object({ after: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(50) })
    .safeParse({ after: q.get('after') ?? undefined, limit: q.get('limit') ?? undefined });
  if (!parsed.success) return Response.json({ error: 'invalid_query' }, { status: 400, headers });
  try {
    if (!(await consumeAttempt('integration.http.ip:' + (await clientIp()), 300, 60)))
      return Response.json(
        { error: 'rate_limited' },
        { status: 429, headers: { ...headers, 'Retry-After': '60' } },
      );
    const { data, error } = await createSupabaseAdminClient().rpc('integration_read', {
      p_prefix: key.prefix,
      p_hash: key.hash,
      p_scope: resources[resource as keyof typeof resources],
      p_limit: parsed.data.limit,
      ...(parsed.data.after ? { p_after: parsed.data.after } : {}),
    });
    if (error) throw new Error('rpc_failed');
    const r = readResponse.parse(data);
    if (r.status === 200)
      return Response.json({ data: r.data ?? [], next_cursor: r.next_cursor ?? null }, { headers });
    if (r.status === 429)
      return Response.json(
        { error: 'rate_limited' },
        { status: 429, headers: { ...headers, 'Retry-After': '60' } },
      );
    if (r.status === 401 || r.status === 403)
      return Response.json(
        { error: r.status === 401 ? 'unauthorized' : 'forbidden' },
        { status: r.status, headers },
      );
    throw new Error('invalid_response');
  } catch {
    return Response.json({ error: 'unavailable' }, { status: 503, headers });
  }
}
