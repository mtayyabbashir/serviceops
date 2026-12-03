import { isAuthorizedCronRequest } from '@/modules/email/signatures';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { config, sendTemplate } from '@/modules/whatsapp/provider';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const NO_STORE = { 'Cache-Control': 'no-store' };

async function handle(request: Request) {
  if (!isAuthorizedCronRequest(request.headers.get('authorization'), process.env.CRON_SECRET))
    return Response.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  try {
    const c = config();
    if (!c) return Response.json({ ok: true, disabled: true }, { headers: NO_STORE });
    const db = createSupabaseAdminClient();
    let processed = 0;
    const deadline = Date.now() + 35_000;
    while (processed < 5 && Date.now() < deadline) {
      const { data, error } = await db.rpc('whatsapp_claim', {
        p_tenant_id: c.WHATSAPP_TENANT_ID,
        p_limit: 1,
      });
      if (error) throw new Error('claim_failed');
      const message = data?.[0];
      if (!message) break;
      const result = await sendTemplate(c, message);
      const done = await db.rpc('whatsapp_finish', {
        p_tenant_id: c.WHATSAPP_TENANT_ID,
        p_id: message.id,
        p_attempt: message.attempt,
        p_status: result.status,
        ...(result.providerId ? { p_provider_id: result.providerId } : {}),
        ...(result.error ? { p_error: result.error } : {}),
      });
      if (done.error) throw new Error('finish_failed');
      processed += 1;
    }
    return Response.json({ ok: true, processed }, { headers: NO_STORE });
  } catch {
    return Response.json({ error: 'worker_failed' }, { status: 503, headers: NO_STORE });
  }
}

export const GET = handle;
export const POST = handle;
