import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { isAuthorizedCronRequest } from '@/modules/email/signatures';
import { deliveryList } from '@/modules/integrations/schema';
import { deliverWebhook } from '@/modules/integrations/transport';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const headers = { 'Cache-Control': 'no-store' };
async function handle(request: Request) {
  if (!isAuthorizedCronRequest(request.headers.get('authorization'), process.env.CRON_SECRET))
    return Response.json({ error: 'unauthorized' }, { status: 401, headers });
  if (process.env.INTEGRATION_WEBHOOK_ENABLED !== 'true')
    return Response.json({ enabled: false, processed: 0 }, { headers });
  try {
    const db = createSupabaseAdminClient();
    const result = await db.rpc('integration_claim', { p_limit: 5 });
    if (result.error) throw new Error('claim_failed');
    const jobs = deliveryList.parse(result.data);
    let processed = 0;
    for (const j of jobs) {
      let status = 0;
      let error = '';
      let retry = true;
      try {
        status = await deliverWebhook(j, async () => {
          const check = await db.rpc('integration_send_allowed', { p_id: j.id, p_lease: j.lease });
          return !check.error && check.data === true;
        });
        retry = status === 408 || status === 429 || status >= 500 || status === 0;
        if (status < 200 || status >= 300) error = 'http_failure';
      } catch (e) {
        const known = [
          'destination_not_approved',
          'destination_not_public',
          'payload_too_large',
          'access_revoked',
          'webhooks_not_configured',
        ];
        const reason = e instanceof Error ? e.message : 'unknown';
        error = known.includes(reason) ? reason : 'transport_failed';
        retry = !known.includes(reason);
      }
      const finished = await db.rpc('integration_finish', {
        p_id: j.id,
        p_lease: j.lease,
        p_http_status: status,
        p_error: error,
        p_retry: retry,
      });
      if (!finished.error && finished.data) processed++;
    }
    const ok = processed === jobs.length;
    return Response.json(
      { ok, enabled: true, claimed: jobs.length, processed, ...(ok ? {} : { error: 'finish_failed' }) },
      { status: ok ? 200 : 503, headers },
    );
  } catch {
    return Response.json({ error: 'worker_failed' }, { status: 503, headers });
  }
}
export const GET = handle;
export const POST = handle;
