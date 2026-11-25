import 'server-only';
import { after } from 'next/server';
import { parseEmailEnv } from '@/lib/env/email';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { supabasePublicConfig } from '@/lib/supabase/config';
import { createEmailProvider } from './provider-factory';
import { parseAllowList, parseMailbox } from './recipients';
import { SupabaseOutboxRepository } from './repository';
import { EmailService } from './service';

/**
 * Wires EmailService for trusted server code: outbox worker route, webhook route, and (from FEAT-006)
 * server actions that enqueue email. Uses the privileged client (PERMISSIONS.md "Privileged operations").
 */
export function createOutboxRepository() {
  return new SupabaseOutboxRepository(createSupabaseAdminClient());
}

export function createEmailService(repository = createOutboxRepository()) {
  const env = parseEmailEnv(process.env);
  const { NEXT_PUBLIC_APP_URL } = supabasePublicConfig();
  const from = parseMailbox(env.EMAIL_FROM);
  if (!from) throw new Error('EMAIL_FROM is not a single valid mailbox');
  return new EmailService({
    provider: createEmailProvider(env),
    repository,
    from,
    replyTo: env.EMAIL_REPLY_TO,
    recipientPolicy: parseAllowList(env.EMAIL_ALLOWED_RECIPIENTS, env.EMAIL_ALLOW_ALL_RECIPIENTS),
    renderContext: { appUrl: NEXT_PUBLIC_APP_URL, supportEmail: env.EMAIL_REPLY_TO },
  });
}

/**
 * Attempts delivery right after the current response is sent (EMAIL_ARCHITECTURE §2: `after()` first,
 * cron for the rest). Call from a Server Action or Route Handler after enqueueing. Failures are left
 * to the outbox retry policy; nothing is thrown to the caller.
 */
export function deliverOutboxAfterResponse() {
  after(async () => {
    try {
      await createEmailService().drainOutbox({ maxMessages: 5, batchSize: 3, timeBudgetMs: 10_000 });
    } catch (error) {
      console.error(
        JSON.stringify({
          event: 'email.outbox.after_error',
          error: error instanceof Error ? error.name : 'unknown',
        }),
      );
    }
  });
}
