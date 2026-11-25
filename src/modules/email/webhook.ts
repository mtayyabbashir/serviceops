import { z } from 'zod';
import { parseMailbox } from './recipients';

/**
 * Minimal view of a Resend webhook payload (only what the status model needs; everything else,
 * including subject and headers, is dropped). Unknown event types are accepted and stored without a
 * status change.
 */
const resendEventSchema = z.object({
  type: z
    .string()
    .max(60)
    .regex(/^[a-z_]+\.[a-z_]+$/),
  created_at: z.string().max(64).optional(),
  data: z
    .object({
      email_id: z.string().min(1).max(200).optional(),
      to: z.union([z.array(z.string().max(320)), z.string().max(320)]).optional(),
      bounce: z
        .object({ type: z.string().max(40).optional() })
        .loose()
        .optional(),
    })
    .loose()
    .optional(),
});

export interface ParsedResendEvent {
  type: string;
  occurredAt: string | null;
  providerMessageId: string | null;
  recipient: string | null;
  bounceType: string | null;
}

export function parseResendEvent(body: string): ParsedResendEvent | null {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return null;
  }
  const parsed = resendEventSchema.safeParse(json);
  if (!parsed.success) return null;
  const { type, created_at, data } = parsed.data;
  const occurred =
    created_at && !Number.isNaN(Date.parse(created_at)) ? new Date(created_at).toISOString() : null;
  const to = Array.isArray(data?.to) ? data.to[0] : data?.to;
  return {
    type,
    occurredAt: occurred,
    providerMessageId: data?.email_id ?? null,
    // Resend may send `Name <address>`; only a single valid address is kept.
    recipient: to ? (parseMailbox(to)?.email ?? null) : null,
    bounceType: data?.bounce?.type ?? null,
  };
}
