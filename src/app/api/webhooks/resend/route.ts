import { NextResponse, type NextRequest } from 'next/server';
import { verifySvixSignature } from '@/modules/email/signatures';
import { createOutboxRepository } from '@/modules/email/server';
import { parseResendEvent } from '@/modules/email/webhook';

/**
 * Resend delivery webhooks (EMAIL_ARCHITECTURE §5, FR-007-05). The Svix signature is verified on the
 * RAW body before anything is parsed; stale timestamps are refused (replay); events are stored
 * idempotently on svix-id. Refusals are audited (rate-capped in the database). No session, no CORS.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 64 * 1024;
const NO_STORE = { 'Cache-Control': 'no-store' };

export async function POST(request: NextRequest) {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > MAX_BODY_BYTES)
    return NextResponse.json({ error: 'too_large' }, { status: 413, headers: NO_STORE });
  const body = await request.text();
  if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'too_large' }, { status: 413, headers: NO_STORE });
  }

  const svixId = request.headers.get('svix-id');
  const verification = verifySvixSignature({
    id: svixId,
    timestamp: request.headers.get('svix-timestamp'),
    signature: request.headers.get('svix-signature'),
    body,
    secret: process.env.RESEND_WEBHOOK_SECRET,
  });

  try {
    const repository = createOutboxRepository();
    if (!verification.ok) {
      await repository.webhookRejected(verification.reason).catch(() => undefined);
      // Not configured: 503 so the provider retries once the secret is set. Otherwise 401.
      const status = verification.reason === 'not_configured' ? 503 : 401;
      return NextResponse.json({ error: 'unauthorized' }, { status, headers: NO_STORE });
    }
    const event = parseResendEvent(body);
    if (!event || !svixId) {
      await repository.webhookRejected('invalid_payload').catch(() => undefined);
      return NextResponse.json({ error: 'invalid_payload' }, { status: 400, headers: NO_STORE });
    }
    await repository.recordEvent(svixId, event);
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
