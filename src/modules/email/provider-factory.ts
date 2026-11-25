import { ConsoleProvider } from './providers/console';
import { FakeProvider } from './providers/fake';
import { MailpitProvider } from './providers/mailpit';
import { ResendProvider } from './providers/resend';
import type { EmailProvider, EmailProviderName } from './types';

export interface ProviderSettings {
  EMAIL_PROVIDER: EmailProviderName;
  RESEND_API_KEY?: string;
  MAILPIT_URL?: string;
}

/** Chooses the delivery provider from configuration (EMAIL_PROVIDER). */
export function createEmailProvider(settings: ProviderSettings): EmailProvider {
  switch (settings.EMAIL_PROVIDER) {
    case 'resend':
      if (!settings.RESEND_API_KEY) throw new Error('RESEND_API_KEY is required when EMAIL_PROVIDER=resend');
      return new ResendProvider(settings.RESEND_API_KEY);
    case 'mailpit':
      return new MailpitProvider(settings.MAILPIT_URL);
    case 'console':
      return new ConsoleProvider();
    case 'fake':
      return new FakeProvider();
  }
}
