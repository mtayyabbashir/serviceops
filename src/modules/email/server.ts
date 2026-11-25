import 'server-only';
import { parseServerEnv } from '@/lib/env/server';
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
  const env = parseServerEnv(process.env);
  const { NEXT_PUBLIC_APP_URL } = supabasePublicConfig();
  const from = parseMailbox(env.EMAIL_FROM);
  if (!from) throw new Error('EMAIL_FROM is not a single valid mailbox');
  return new EmailService({
    provider: createEmailProvider(env),
    repository,
    from,
    replyTo: env.EMAIL_REPLY_TO,
    recipientPolicy: parseAllowList(env.EMAIL_ALLOWED_RECIPIENTS),
    renderContext: { appUrl: NEXT_PUBLIC_APP_URL, supportEmail: env.EMAIL_REPLY_TO },
  });
}
