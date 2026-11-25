import {
  EmailSendError,
  type EmailProvider,
  type OutgoingEmail,
  type SendOptions,
  type SendResult,
} from '../types';

/** In-memory provider for unit tests. Records what would be sent; can be told to fail. */
export class FakeProvider implements EmailProvider {
  readonly name = 'fake' as const;
  readonly sent: { message: OutgoingEmail; idempotencyKey: string; providerMessageId: string }[] = [];
  private failures: EmailSendError[] = [];
  private counter = 0;

  constructor(readonly deliversExternally = false) {}

  /** The next calls to send() throw these errors, in order. */
  failNext(...errors: EmailSendError[]) {
    this.failures.push(...errors);
  }

  async send(message: OutgoingEmail, { idempotencyKey }: SendOptions): Promise<SendResult> {
    const failure = this.failures.shift();
    if (failure) throw failure;
    const providerMessageId = `fake-${++this.counter}`;
    this.sent.push({ message, idempotencyKey, providerMessageId });
    return { providerMessageId };
  }
}
