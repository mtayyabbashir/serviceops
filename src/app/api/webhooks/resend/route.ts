import { NextResponse, type NextRequest } from 'next/server';
import { verifySvixSignature } from '@/modules/email/signatures';
import { createOutboxRepository } from '@/modules/email/server';
import { parseResendEvent } from '@/modules/email/webhook';
import { RejectionSampler } from '@/modules/email/rejection-sampler';
import { decodeUtf8, readBoundedBody } from '@/lib/http/bounded-body';

/**
 * Resend delivery webhooks (EMAIL_ARCHITECTURE §5, FR-007-05). The Svix signature is verified on the
 * RAW body before anything is parsed; stale timestamps are refused (replay); events are stored
 * idempotently on svix-id. Every refusal answers 401 (also when no secret is configured, so the
 * configuration isn't revealed, review MN-7). Refusals are audited, sampled per instance so forged
 * traffic doesn't cost a database call per request (the database caps them again at 60/hour).
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 64 * 1024;
const NO_STORE = { 'Cache-Control': 'no-store' };
const sampler = new RejectionSampler(10, 60_000);

async function refuse(reason: string, status = 401) {
  if (sampler.allow()) {
    try {
      await createOutboxRepository().webhookRejected(reason);
    } catch {
      // Auditing a refusal must never change the answer.
    }
  }
  return NextResponse.json(
    { error: status === 401 ? 'unauthorized' : 'invalid_request' },
    { status, headers: NO_STORE },
  );
}

export async function POST(request: NextRequest) {
  const read = await readBoundedBody(request, MAX_BODY_BYTES);
  if (!read.ok)
    return NextResponse.json(
      { error: read.status === 413 ? 'too_large' : 'invalid_request' },
      { status: read.status, headers: NO_STORE },
    );
  const body = decodeUtf8(read.bytes);
  if (body === null) return refuse('invalid_encoding', 400);

  const svixId = request.headers.get('svix-id');
  const verification = verifySvixSignature({
    id: svixId,
    timestamp: request.headers.get('svix-timestamp'),
    signature: request.headers.get('svix-signature'),
    body,
    secret: process.env.RESEND_WEBHOOK_SECRET,
  });
  if (!verification.ok) return refuse(verification.reason);

  const event = parseResendEvent(body);
  if (!event || !svixId || svixId.length > 100) return refuse('invalid_payload', 400);

  try {
    await createOutboxRepository().recordEvent(svixId, event);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'email.webhook.error',
        error: error instanceof Error ? error.name : 'unknown',
      }),
    );
    // 500 makes Resend retry; the svix-id makes the retry idempotent.
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: NO_STORE });
  }
}
