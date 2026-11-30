import {
  isEmptyPolicy,
  isRecipientAllowed,
  isValidEmailAddress,
  normalizeEmail,
  type RecipientPolicy,
} from './recipients';
import {
  TEMPLATE_VERSIONS,
  TemplateRenderError,
  renderTemplate,
  type RenderContext,
  type TemplateKey,
  type TemplateVariables,
} from './templates';
import { EmailSendError, type EmailAddress, type EmailProvider, type EmailProviderName } from './types';

/**
 * EmailService (EMAIL_ARCHITECTURE §2): enqueue into the outbox, and the worker that drains it.
 * Business logic only: persistence goes through OutboxRepository, delivery through EmailProvider.
 */

export interface EnqueueInput {
  type: TemplateKey;
  recipient: string;
  variables: Record<string, unknown>;
  idempotencyKey: string;
  templateVersion: number;
  tenantId?: string | null;
  recipientUserId?: string | null;
  relatedType?: string | null;
  relatedId?: string | null;
}

export interface ClaimedEmail {
  id: string;
  type: string;
  templateVersion: number;
  recipient: string;
  variables: unknown;
  attempt: number;
  tenantId: string | null;
}

export interface OutboxRepository {
  enqueue(input: EnqueueInput): Promise<string>;
  campaignSendAllowed?(id: string): Promise<boolean>;
  claimBatch(limit: number, leaseSeconds: number): Promise<ClaimedEmail[]>;
  markSent(
    id: string,
    attempt: number,
    provider: EmailProviderName,
    providerMessageId: string,
  ): Promise<boolean>;
  markFailed(id: string, attempt: number, errorCode: string, permanent: boolean): Promise<string>;
  /** Returns a claimed but unsent message to the queue without using up an attempt. */
  releaseClaim(id: string, attempt: number): Promise<boolean>;
}

export interface EmailServiceConfig {
  provider: EmailProvider;
  repository: OutboxRepository;
  from: EmailAddress;
  replyTo?: string;
  recipientPolicy: RecipientPolicy;
  renderContext: RenderContext;
  now?: () => number;
}

export interface DrainOptions {
  /** Upper bound of messages handled in one run (default 25). */
  maxMessages?: number;
  /** Messages claimed per round trip (default 3). */
  batchSize?: number;
  /** Lease per claimed message, seconds (default 120; longer than the route's maxDuration). */
  leaseSeconds?: number;
  /**
   * No new send starts after this many milliseconds (default 25 s). Must leave room for one provider
   * timeout (8 s) plus database calls inside the function's maxDuration (review MJ-1).
   */
  timeBudgetMs?: number;
}

export interface DrainSummary {
  claimed: number;
  sent: number;
  retrying: number;
  failed: number;
  stale: number;
  /** Claimed but handed back unsent because the time budget ran out. */
  released: number;
}

/** Thrown before anything is claimed when delivery is misconfigured; messages stay queued (MN-3). */
export class EmailConfigurationError extends Error {
  constructor(readonly code: 'empty_recipient_allow_list') {
    super(code);
    this.name = 'EmailConfigurationError';
  }
}

export class EnqueueError extends Error {
  constructor(readonly code: 'invalid_recipient' | 'invalid_variables' | 'unknown_template') {
    super(code);
    this.name = 'EnqueueError';
  }
}

export class EmailService {
  constructor(private readonly config: EmailServiceConfig) {}

  /**
   * Validates and stores an email in the outbox; returns the message id. Enqueueing again with the same
   * idempotency key returns the same id. The template is rendered once here so bad variables fail the
   * caller immediately; the rendered body itself is not stored.
   */
  async enqueue<K extends TemplateKey>(input: {
    type: K;
    to: string;
    variables: TemplateVariables<K>;
    idempotencyKey: string;
    tenantId?: string | null;
    recipientUserId?: string | null;
    related?: { type: string; id: string };
  }): Promise<string> {
    const recipient = normalizeEmail(input.to);
    if (!isValidEmailAddress(recipient)) throw new EnqueueError('invalid_recipient');
    try {
      renderTemplate(input.type, TEMPLATE_VERSIONS[input.type], input.variables, this.config.renderContext);
    } catch (error) {
      if (error instanceof TemplateRenderError) {
        throw new EnqueueError(error.code === 'unknown_template' ? 'unknown_template' : 'invalid_variables');
      }
      throw error;
    }
    return this.config.repository.enqueue({
      type: input.type,
      recipient,
      variables: input.variables as Record<string, unknown>,
      idempotencyKey: input.idempotencyKey,
      templateVersion: TEMPLATE_VERSIONS[input.type],
      tenantId: input.tenantId ?? null,
      recipientUserId: input.recipientUserId ?? null,
      relatedType: input.related?.type ?? null,
      relatedId: input.related?.id ?? null,
    });
  }

  /** Worker: claims due messages in small batches and delivers them until a limit is reached. */
  async drainOutbox(options: DrainOptions = {}): Promise<DrainSummary> {
    const { provider, recipientPolicy, repository } = this.config;
    // An external provider with an empty allow-list could only fail every message permanently: refuse
    // to run instead, loudly, and leave the queue untouched until the configuration is fixed (MN-3).
    if (provider.deliversExternally && isEmptyPolicy(recipientPolicy)) {
      throw new EmailConfigurationError('empty_recipient_allow_list');
    }
    const now = this.config.now ?? Date.now;
    const maxMessages = clamp(options.maxMessages ?? 25, 1, 100);
    const batchSize = clamp(options.batchSize ?? 3, 1, 50);
    const leaseSeconds = clamp(options.leaseSeconds ?? 120, 30, 900);
    const deadline = now() + clamp(options.timeBudgetMs ?? 25_000, 1_000, 280_000);
    const summary: DrainSummary = { claimed: 0, sent: 0, retrying: 0, failed: 0, stale: 0, released: 0 };

    while (summary.claimed < maxMessages && now() < deadline) {
      const batch = await repository.claimBatch(
        Math.min(batchSize, maxMessages - summary.claimed),
        leaseSeconds,
      );
      if (batch.length === 0) break;
      summary.claimed += batch.length;
      // Sequential on purpose: providers rate-limit (Resend: a few requests per second).
      for (const message of batch) {
        // The deadline is checked before EVERY send (MJ-1): what can't start in time goes back unsent.
        if (now() >= deadline) {
          const released = await repository.releaseClaim(message.id, message.attempt).catch(() => false);
          summary[released ? 'released' : 'stale'] += 1;
          continue;
        }
        const outcome = await this.deliver(message);
        summary[outcome] += 1;
      }
    }
    return summary;
  }

  private async deliver(message: ClaimedEmail): Promise<'sent' | 'retrying' | 'failed' | 'stale'> {
    const { provider, repository } = this.config;
    let code: string;
    let permanent: boolean;
    try {
      const recipient = normalizeEmail(message.recipient);
      if (!isValidEmailAddress(recipient)) throw new EmailSendError('invalid_recipient', true);
      if (provider.deliversExternally && !isRecipientAllowed(recipient, this.config.recipientPolicy)) {
        throw new EmailSendError('recipient_not_allowed', true);
      }
      // Marketing messages require an explicit live consent/cancellation check for every attempt.
      if (message.type === 'marketing_campaign' && !(await repository.campaignSendAllowed?.(message.id))) {
        throw new EmailSendError('campaign_send_not_allowed', true);
      }
      const rendered = renderTemplate(
        message.type,
        message.templateVersion,
        message.variables,
        this.config.renderContext,
      );
      const result = await provider.send(
        {
          from: this.config.from,
          to: recipient,
          replyTo: this.config.replyTo,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
        },
        { idempotencyKey: message.id },
      );
      // The provider accepted the message. If recording that fails, the lease expires and the retry reuses
      // the same Idempotency-Key, so the provider does not send twice. Never report it as a failure.
      const recorded = await repository
        .markSent(message.id, message.attempt, provider.name, result.providerMessageId)
        .catch(() => false);
      return recorded ? 'sent' : 'stale';
    } catch (error) {
      if (error instanceof EmailSendError) {
        code = error.code;
        permanent = error.permanent;
      } else if (error instanceof TemplateRenderError) {
        code = `template_${error.code}`;
        permanent = true;
      } else {
        code = 'unexpected_error';
        permanent = false;
      }
    }
    // A database error here must not abort the batch (MN-8): the lease expires and the claim retries.
    const status = await repository
      .markFailed(message.id, message.attempt, code, permanent)
      .catch(() => 'stale');
    if (status === 'queued') return 'retrying';
    if (status === 'failed') return 'failed';
    return 'stale';
  }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(Math.trunc(value), min), max);
}
