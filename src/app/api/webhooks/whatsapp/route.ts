import { z } from 'zod';
import { config, validSignature } from '@/modules/whatsapp/provider';
import { constantTimeEqual } from '@/modules/email/signatures';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { decodeUtf8, readBoundedBody } from '@/lib/http/bounded-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'no-store' };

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
      return new Response('Forbidden', { status: 403, headers: NO_STORE });
    return new Response(q.get('hub.challenge') ?? '', {
      headers: { ...NO_STORE, 'Content-Type': 'text/plain' },
    });
  } catch {
    return new Response('Unavailable', { status: 503, headers: NO_STORE });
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
    if (!c) return new Response('Unavailable', { status: 503, headers: NO_STORE });
    const read = await readBoundedBody(request, 262144);
    if (!read.ok)
      return new Response(read.status === 413 ? 'Too large' : 'Invalid payload', {
        status: read.status,
        headers: NO_STORE,
      });
    const raw = Buffer.from(read.bytes);
    if (!validSignature(raw, request.headers.get('x-hub-signature-256'), c.WHATSAPP_APP_SECRET))
      return new Response('Forbidden', { status: 403, headers: NO_STORE });
    const body = decodeUtf8(raw);
    if (body === null) return new Response('Invalid payload', { status: 400, headers: NO_STORE });
    let payload: unknown;
    try {
      payload = JSON.parse(body);
    } catch {
      return new Response('Invalid payload', { status: 400, headers: NO_STORE });
    }
    const parsed = schema.safeParse(payload);
    if (!parsed.success) return new Response('Invalid payload', { status: 400, headers: NO_STORE });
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
    return new Response('OK', { headers: NO_STORE });
  } catch {
    return new Response('Retry', { status: 500, headers: NO_STORE });
  }
}
