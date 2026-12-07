import { NextResponse, type NextRequest } from 'next/server';
import { isAuthorizedCronRequest } from '@/modules/email/signatures';
import { createEmailService, createOutboxRepository } from '@/modules/email/server';
import type { DrainSummary } from '@/modules/email/service';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { expireInvitations } from '@/modules/invitations/server';
import { isModuleEnabled } from '@/modules/access/modules';

/**
 * Email outbox worker (EMAIL_ARCHITECTURE §2, FR-007-04). Called by Vercel Cron (GET, with
 * `Authorization: Bearer ${CRON_SECRET}`) or manually with POST and the same header. Delivers a bounded
 * number of due messages, then applies the retention purge and marks expired invitations (FEAT-006). No user session; privileged client only
 * after the secret check (PERMISSIONS.md "Privileged operations").
 *
 * Timing (review MJ-1): no send starts after 25 s; each send is capped at 8 s by the provider, so a run
 * ends well inside maxDuration (60 s), and the 120 s lease outlives the function.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'no-store' };

function logError(event: string, error: unknown) {
  // Error class only: messages could contain configuration details.
  console.error(JSON.stringify({ event, error: error instanceof Error ? error.name : 'unknown' }));
}

async function handle(request: NextRequest) {
  if (!isAuthorizedCronRequest(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  }
  let repository;
  try {
    repository = createOutboxRepository();
  } catch (error) {
    logError('email.outbox.error', error);
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: NO_STORE });
  }

  // Campaign sending needs both the provider switch and the messaging module (D-15).
  const campaignEnabled = process.env.CAMPAIGN_EMAIL_ENABLED === 'true' && isModuleEnabled('messaging');
  let campaignsQueued: number | null = null;
  if (campaignEnabled) {
    try {
      const result = await createSupabaseAdminClient().rpc('campaign_dispatch', { p_limit: 25 });
      if (result.error) throw new Error('campaign_dispatch_failed');
      campaignsQueued = result.data;
    } catch (error) {
      logError('campaign.dispatch.error', error);
    }
  }
  let reportsQueued: number | null = null;
  try {
    const result = await createSupabaseAdminClient().rpc('report_dispatch_due', { p_limit: 25 });
    if (result.error) throw new Error('report_dispatch_failed');
    reportsQueued = result.data;
  } catch (error) {
    logError('report.dispatch.error', error);
  }
  let summary: DrainSummary | null = null;
  let drainFailed = false;
  try {
    summary = await createEmailService(repository).drainOutbox({
      maxMessages: 25,
      batchSize: 3,
      timeBudgetMs: 25_000,
    });
  } catch (error) {
    drainFailed = true;
    logError('email.outbox.error', error);
  }

  // Retention runs even when delivery failed (MN-8).
  let purged: number | null = null;
  try {
    purged = await repository.purgeExpired();
  } catch (error) {
    logError('email.outbox.purge_error', error);
  }

  // FEAT-006: pending invitations past their expiry become expired (also independent of delivery).
  let invitationsExpired: number | null = null;
  try {
    invitationsExpired = await expireInvitations();
  } catch (error) {
    logError('invitations.expiry_error', error);
  }

  let workflowsProcessed: number | null = null;
  try {
    const result = await createSupabaseAdminClient().rpc('workflow_process', { p_limit: 25 });
    if (result.error) throw new Error('workflow_process_failed');
    workflowsProcessed = result.data;
  } catch (error) {
    logError('workflow.worker.error', error);
  }

  // Preserve independent housekeeping, but do not tell monitoring that a partial failure succeeded.
  const failedStages = [
    ...(drainFailed ? ['outbox'] : []),
    ...(purged === null ? ['retention'] : []),
    ...(invitationsExpired === null ? ['invitations'] : []),
    ...(campaignEnabled && campaignsQueued === null ? ['campaigns'] : []),
    ...(reportsQueued === null ? ['reports'] : []),
    ...(workflowsProcessed === null ? ['workflows'] : []),
  ];
  const ok = failedStages.length === 0;
  return NextResponse.json(
    {
      ok,
      ...summary,
      purged,
      invitationsExpired,
      campaignsQueued,
      reportsQueued,
      workflowsProcessed,
      ...(ok ? {} : { error: 'worker_partial_failure', failedStages }),
    },
    { status: ok ? 200 : 503, headers: NO_STORE },
  );
}

export const GET = handle;
export const POST = handle;
