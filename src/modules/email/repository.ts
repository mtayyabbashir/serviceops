import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@/lib/supabase/database.types';
import type { ParsedResendEvent } from './webhook';
import type { ClaimedEmail, EnqueueInput, OutboxRepository } from './service';
import type { EmailProviderName } from './types';

/**
 * Outbox persistence through the service-role-only database functions (migration
 * `…_feat007_email_outbox.sql`). Requires the PRIVILEGED client (docs/PERMISSIONS.md "Privileged
 * operations": email outbox worker and Resend webhook processing).
 */
export class SupabaseOutboxRepository implements OutboxRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async enqueue(input: EnqueueInput): Promise<string> {
    const { data, error } = await this.db.rpc('email_enqueue', {
      p_type: input.type,
      p_recipient: input.recipient,
      p_variables: input.variables as Json,
      p_idempotency_key: input.idempotencyKey,
      p_template_version: input.templateVersion,
      ...(input.tenantId ? { p_tenant_id: input.tenantId } : {}),
      ...(input.recipientUserId ? { p_recipient_user_id: input.recipientUserId } : {}),
      ...(input.relatedType ? { p_related_type: input.relatedType } : {}),
      ...(input.relatedId ? { p_related_id: input.relatedId } : {}),
    });
    if (error || !data) throw new Error(`email_enqueue failed: ${error?.message ?? 'no id'}`);
    return data;
  }

  async claimBatch(limit: number, leaseSeconds: number): Promise<ClaimedEmail[]> {
    const { data, error } = await this.db.rpc('email_claim_batch', {
      p_limit: limit,
      p_lease_seconds: leaseSeconds,
    });
    if (error) throw new Error(`email_claim_batch failed: ${error.code ?? 'unknown'}`);
    return (data ?? []).map((row) => ({
      id: row.id,
      type: row.type,
      templateVersion: row.template_version,
      recipient: row.recipient_email,
      variables: row.variables,
      attempt: row.attempt,
      tenantId: row.tenant_id,
    }));
  }

  async campaignSendAllowed(id: string): Promise<boolean> {
    if (process.env.CAMPAIGN_EMAIL_ENABLED !== 'true') return false;
    const { data, error } = await this.db.rpc('campaign_send_allowed', { p_message_id: id });
    if (error) throw new Error('campaign consent check failed');
    return data === true;
  }

  async markSent(id: string, attempt: number, provider: EmailProviderName, providerMessageId: string) {
    const { data, error } = await this.db.rpc('email_mark_sent', {
      p_id: id,
      p_attempt: attempt,
      p_provider: provider,
      p_provider_message_id: providerMessageId,
    });
    if (error) throw new Error(`email_mark_sent failed: ${error.code ?? 'unknown'}`);
    return data === true;
  }

  async markFailed(id: string, attempt: number, errorCode: string, permanent: boolean) {
    const { data, error } = await this.db.rpc('email_mark_failed', {
      p_id: id,
      p_attempt: attempt,
      p_error: errorCode,
      p_permanent: permanent,
    });
    if (error) throw new Error(`email_mark_failed failed: ${error.code ?? 'unknown'}`);
    return data ?? 'stale';
  }

  async releaseClaim(id: string, attempt: number) {
    const { data, error } = await this.db.rpc('email_release_claim', { p_id: id, p_attempt: attempt });
    if (error) throw new Error(`email_release_claim failed: ${error.code ?? 'unknown'}`);
    return data === true;
  }

  async recordEvent(svixId: string, event: ParsedResendEvent): Promise<string> {
    const { data, error } = await this.db.rpc('email_record_event', {
      p_svix_id: svixId,
      p_type: event.type,
      p_occurred_at: event.occurredAt ?? new Date().toISOString(),
      p_provider_message_id: event.providerMessageId ?? '',
      ...(event.recipient ? { p_recipient: event.recipient } : {}),
      ...(event.bounceType ? { p_bounce_type: event.bounceType } : {}),
    });
    if (error) throw new Error(`email_record_event failed: ${error.code ?? 'unknown'}`);
    return data ?? 'recorded';
  }

  async webhookRejected(reason: string): Promise<void> {
    await this.db.rpc('email_webhook_rejected', { p_reason: reason });
  }

  async purgeExpired(retentionDays = 180): Promise<number> {
    const { data, error } = await this.db.rpc('email_purge_expired', { p_retention_days: retentionDays });
    if (error) throw new Error(`email_purge_expired failed: ${error.code ?? 'unknown'}`);
    return data ?? 0;
  }
}
