import { randomUUID } from 'node:crypto';
import { maskEmail } from '../recipients';
import type { EmailProvider, OutgoingEmail, SendOptions, SendResult } from '../types';

type Logger = (line: string) => void;

/**
 * Logs that a message would have been sent, with metadata only: never the body, links or tokens, and
 * the recipient masked (threat T10). Used where no real delivery is wanted (e.g. staging before the
 * sending domain is verified). Nothing is delivered.
 */
export class ConsoleProvider implements EmailProvider {
  readonly name = 'console' as const;
  readonly deliversExternally = false;

  // eslint-disable-next-line no-console
  constructor(private readonly log: Logger = (line) => console.info(line)) {}

  async send(message: OutgoingEmail, { idempotencyKey }: SendOptions): Promise<SendResult> {
    const providerMessageId = `console:${randomUUID()}`;
    this.log(
      JSON.stringify({
        event: 'email.console_provider',
        messageId: idempotencyKey,
        providerMessageId,
        to: maskEmail(message.to),
        subjectLength: message.subject.length,
        htmlBytes: Buffer.byteLength(message.html),
        textBytes: Buffer.byteLength(message.text),
      }),
    );
    return { providerMessageId };
  }
}
