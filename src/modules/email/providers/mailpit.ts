import {
  PermanentEmailError,
  TransientEmailError,
  type EmailProvider,
  type OutgoingEmail,
  type SendOptions,
  type SendResult,
} from '../types';

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export const DEFAULT_MAILPIT_URL = 'http://127.0.0.1:54324';

/**
 * Local development provider: Mailpit's HTTP send API (`POST /api/v1/send`, Mailpit ≥ 1.21; the local
 * stack runs 1.31). Mail is caught locally and never leaves the machine, so the allow-list does not
 * apply. Refuses non-loopback URLs so a misconfiguration can't turn it into a relay.
 */
export class MailpitProvider implements EmailProvider {
  readonly name = 'mailpit' as const;
  readonly deliversExternally = false;
  private readonly endpoint: string;

  constructor(
    baseUrl: string = DEFAULT_MAILPIT_URL,
    private readonly fetchImpl: FetchLike = fetch,
  ) {
    const url = new URL(baseUrl);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || !/^https?:$/.test(url.protocol)) {
      throw new Error('MailpitProvider only accepts a loopback URL');
    }
    this.endpoint = new URL('/api/v1/send', url).toString();
  }

  async send(message: OutgoingEmail, { idempotencyKey }: SendOptions): Promise<SendResult> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          From: { Email: message.from.email, Name: message.from.name ?? '' },
          To: [{ Email: message.to }],
          ...(message.replyTo ? { ReplyTo: [{ Email: message.replyTo }] } : {}),
          Subject: message.subject,
          HTML: message.html,
          Text: message.text,
          Headers: { 'X-ServiceOps-Message-Id': idempotencyKey },
        }),
        signal: AbortSignal.timeout(5_000),
        cache: 'no-store',
      });
    } catch {
      throw new TransientEmailError('mailpit_unreachable');
    }
    const payload = (await response.json().catch(() => null)) as { ID?: unknown } | null;
    if (response.ok && typeof payload?.ID === 'string') return { providerMessageId: `mailpit:${payload.ID}` };
    const code = `mailpit_http_${response.status}`;
    throw response.status >= 500 ? new TransientEmailError(code) : new PermanentEmailError(code);
  }
}
