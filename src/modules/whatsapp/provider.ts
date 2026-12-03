import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { constantTimeEqual } from '@/modules/email/signatures';

const envSchema = z.object({
  WHATSAPP_TENANT_ID: z.uuid(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().regex(/^\d{5,30}$/),
  WHATSAPP_ACCESS_TOKEN: z.string().min(20),
  WHATSAPP_APP_SECRET: z.string().min(16),
  WHATSAPP_VERIFY_TOKEN: z.string().min(32),
  WHATSAPP_GRAPH_VERSION: z.string().regex(/^v\d{1,3}\.\d+$/),
  WHATSAPP_CONFIRMATION_TEMPLATE: z.string().regex(/^[a-z0-9_]{1,512}$/),
  WHATSAPP_REMINDER_TEMPLATE: z.string().regex(/^[a-z0-9_]{1,512}$/),
  WHATSAPP_TEMPLATE_LANGUAGE: z
    .string()
    .regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/)
    .default('en_US'),
});
export type Config = z.infer<typeof envSchema>;
export function config() {
  if (process.env.WHATSAPP_ENABLED !== 'true') return null;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) throw new Error('WhatsApp configuration incomplete');
  return parsed.data;
}

export function validSignature(raw: string | Buffer, signature: string | null, secret: string): boolean {
  return (
    !!signature &&
    /^sha256=[0-9a-f]{64}$/.test(signature) &&
    constantTimeEqual(signature, 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex'))
  );
}

export function templatePayload(
  c: Config,
  message: { id: string; kind: string; phone: string; appointment_start: string },
) {
  const date = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Karachi',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(message.appointment_start));
  return {
    messaging_product: 'whatsapp',
    to: message.phone.replace(/^\+/, ''),
    type: 'template',
    biz_opaque_callback_data: message.id,
    template: {
      name: message.kind === 'confirmation' ? c.WHATSAPP_CONFIRMATION_TEMPLATE : c.WHATSAPP_REMINDER_TEMPLATE,
      language: { code: c.WHATSAPP_TEMPLATE_LANGUAGE },
      components: [{ type: 'body', parameters: [{ type: 'text', text: date + ' PKT' }] }],
    },
  };
}

export async function sendTemplate(
  c: Config,
  message: Parameters<typeof templatePayload>[1],
): Promise<{ status: 'accepted' | 'failed' | 'unknown'; providerId?: string; error?: string }> {
  try {
    const res = await fetch(
      'https://graph.facebook.com/' +
        c.WHATSAPP_GRAPH_VERSION +
        '/' +
        c.WHATSAPP_PHONE_NUMBER_ID +
        '/messages',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + c.WHATSAPP_ACCESS_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify(templatePayload(c, message)),
        signal: AbortSignal.timeout(8000),
        cache: 'no-store',
      },
    );
    if (!res.ok)
      return {
        status: res.status >= 500 || res.status === 408 ? 'unknown' : 'failed',
        error: 'http_' + res.status,
      };
    const data = z
      .object({ messages: z.array(z.object({ id: z.string().min(1).max(300) })).min(1) })
      .safeParse(await res.json());
    return data.success
      ? { status: 'accepted', providerId: data.data.messages[0]!.id }
      : { status: 'unknown', error: 'missing_provider_id' };
  } catch {
    return { status: 'unknown', error: 'ambiguous_transport' };
  }
}
