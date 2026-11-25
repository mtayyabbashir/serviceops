import {
  PermanentEmailError,
  TransientEmailError,
  errorToken,
  type EmailProvider,
  type OutgoingEmail,
  type SendOptions,
  type SendResult,
} from '../types';

export const RESEND_API_URL = 'https://api.resend.com/emails';

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** Formats a mailbox for the Resend `from` field; names are quoted and stripped of quotes/brackets. */
function mailbox(email: string, name?: string) {
  const safeName = name?.replace(/["<>\\]/g, '').trim();
  return safeName ? `"${safeName}" <${email}>` : email;
}

/**
 * Resend HTTP API provider (D7-2: plain fetch, no SDK dependency). The `Idempotency-Key` header makes a
 * retried request (e.g. after a worker crash) return the original result instead of sending again.
 * 408/409/429/5xx and network failures are transient; other 4xx responses are permanent.
 */
export class ResendProvider implements EmailProvider {
  readonly name = 'resend' as const;
  readonly deliversExternally = true;

  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: FetchLike = fetch,
    // Kept short so a worker batch always finishes inside the function's maxDuration (review MJ-1).
    private readonly timeoutMs = 8_000,
  ) {}

  async send(message: OutgoingEmail, { idempotencyKey }: SendOptions): Promise<SendResult> {
    let response: Response;
    try {
      response = await this.fetchImpl(RESEND_API_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({
          from: mailbox(message.from.email, message.from.name),
          to: [message.to],
          subject: message.subject,
          html: message.html,
          text: message.text,
          ...(message.replyTo ? { reply_to: message.replyTo } : {}),
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
        cache: 'no-store',
      });
    } catch (error) {
      const timedOut =
        error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      throw new TransientEmailError(timedOut ? 'resend_timeout' : 'resend_network_error');
    }

    const payload = (await response.json().catch(() => null)) as { id?: unknown; name?: unknown } | null;
    if (response.ok) {
      if (typeof payload?.id !== 'string' || !payload.id) throw new TransientEmailError('resend_missing_id');
      return { providerMessageId: payload.id };
    }
    // Only the status and Resend's error *name* are kept: messages can echo addresses.
    const code = `resend_http_${response.status}:${errorToken(payload?.name)}`;
    const transient =
      response.status === 408 || response.status === 409 || response.status === 429 || response.status >= 500;
    if (response.status === 409 && payload?.name === 'invalid_idempotent_request')
      throw new PermanentEmailError(code);
    throw transient ? new TransientEmailError(code) : new PermanentEmailError(code);
  }
}
