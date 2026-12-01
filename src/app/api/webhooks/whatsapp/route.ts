import { z } from 'zod';
import { config, validSignature } from '@/modules/whatsapp/provider';
import { constantTimeEqual } from '@/modules/email/signatures';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const c = config();
    const q = new URL(request.url).searchParams;
    const token = q.get('hub.verify_token');
    if (
      !c ||
      q.get('hub.mode') !== 'subscribe' ||
      !token ||
      !constantTimeEqual(token, c.WHATSAPP_VERIFY_TOKEN)
    )
      return new Response('Forbidden', { status: 403 });
    return new Response(q.get('hub.challenge') ?? '', { headers: { 'Content-Type': 'text/plain' } });
  } catch {
    return new Response('Unavailable', { status: 503 });
  }
}

const schema = z.object({
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          value: z.object({
            metadata: z.object({ phone_number_id: z.string() }).optional(),
            messages: z
              .array(
                z.object({
                  from: z.string(),
                  type: z.string(),
                  text: z.object({ body: z.string() }).optional(),
                }),
              )
              .optional(),
            statuses: z
              .array(
                z.object({
                  id: z.string().min(1).max(300),
                  status: z.string(),
                  biz_opaque_callback_data: z.string().optional(),
                }),
              )
              .optional(),
          }),
        }),
      ),
    }),
  ),
});

export async function POST(request: Request) {
  try {
    const c = config();
    if (!c) return new Response('Unavailable', { status: 503 });
    if (Number(request.headers.get('content-length') ?? '0') > 262144)
      return new Response('Too large', { status: 413 });
    const raw = Buffer.from(await request.arrayBuffer());
    if (raw.length > 262144) return new Response('Too large', { status: 413 });
    if (!validSignature(raw, request.headers.get('x-hub-signature-256'), c.WHATSAPP_APP_SECRET))
      return new Response('Forbidden', { status: 403 });
    const parsed = schema.safeParse(JSON.parse(raw.toString('utf8')));
    if (!parsed.success) return new Response('Invalid payload', { status: 400 });
    const db = createSupabaseAdminClient();
    for (const entry of parsed.data.entry)
      for (const change of entry.changes) {
        if (change.value.metadata?.phone_number_id !== c.WHATSAPP_PHONE_NUMBER_ID) continue;
        for (const incoming of change.value.messages ?? []) {
          if (
            incoming.type === 'text' &&
            /^(stop|unsubscribe|cancel|opt out)$/i.test(incoming.text?.body.trim() ?? '') &&
            /^[1-9][0-9]{7,14}$/.test(incoming.from)
          ) {
            const result = await db.rpc('whatsapp_opt_out', {
              p_tenant_id: c.WHATSAPP_TENANT_ID,
              p_phone: '+' + incoming.from,
            });
            if (result.error) throw new Error('opt_out_failed');
          }
        }
        for (const event of change.value.statuses ?? []) {
          const status = event.status === 'sent' ? 'accepted' : event.status;
          if (!['accepted', 'delivered', 'read', 'failed'].includes(status)) continue;
          const id = z.uuid().safeParse(event.biz_opaque_callback_data);
          const result = await db.rpc('whatsapp_delivery', {
            p_tenant_id: c.WHATSAPP_TENANT_ID,
            p_provider_id: event.id,
            p_status: status,
            ...(id.success ? { p_message_id: id.data } : {}),
          });
          if (result.error) throw new Error('delivery_update_failed');
        }
      }
    return new Response('OK');
  } catch {
    return new Response('Retry', { status: 500 });
  }
}
