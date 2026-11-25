import { NextResponse, type NextRequest } from 'next/server';
import { isAuthorizedCronRequest } from '@/modules/email/signatures';
import { createEmailService, createOutboxRepository } from '@/modules/email/server';
import { expireInvitations } from '@/modules/invitations/server';

/**
 * Email outbox worker (EMAIL_ARCHITECTURE §2, FR-007-04). Called by Vercel Cron (GET, with
 * `Authorization: Bearer ${CRON_SECRET}`) or manually with POST and the same header. Delivers a bounded
 * number of due messages, then applies the retention purge and marks expired invitations (FEAT-006). No user session; privileged client only
 * after the secret check (PERMISSIONS.md "Privileged operations").
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'no-store' };

async function handle(request: NextRequest) {
  if (!isAuthorizedCronRequest(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  }
  try {
    const repository = createOutboxRepository();
    const summary = await createEmailService(repository).drainOutbox({
      maxMessages: 25,
      timeBudgetMs: 40_000,
    });
    const purged = await repository.purgeExpired();
    const invitationsExpired = await expireInvitations();
    return NextResponse.json({ ok: true, ...summary, purged, invitationsExpired }, { headers: NO_STORE });
  } catch (error) {
    // Error class only: messages could contain configuration details.
    console.error(
      JSON.stringify({ event: 'email.outbox.error', error: error instanceof Error ? error.name : 'unknown' }),
    );
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: NO_STORE });
  }
}

export const GET = handle;
export const POST = handle;
