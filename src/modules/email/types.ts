/** Email platform contracts (docs/EMAIL_ARCHITECTURE.md §2). No framework imports. */

export const EMAIL_PROVIDERS = ['resend', 'mailpit', 'console', 'fake'] as const;
export type EmailProviderName = (typeof EMAIL_PROVIDERS)[number];

export interface EmailAddress {
  email: string;
  name?: string;
}

/** A fully rendered message, ready for a provider. Never logged or stored (bodies may hold links). */
export interface OutgoingEmail {
  from: EmailAddress;
  to: string;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
}

export interface SendOptions {
  /** Provider-side de-duplication key; the outbox uses the message id (§4). */
  idempotencyKey: string;
}

export interface SendResult {
  providerMessageId: string;
}

export interface EmailProvider {
  readonly name: EmailProviderName;
  /** True when the provider can deliver to real inboxes (the recipient allow-list applies). */
  readonly deliversExternally: boolean;
  send(message: OutgoingEmail, options: SendOptions): Promise<SendResult>;
}

/**
 * Provider failures. `code` is a short, sanitised identifier (e.g. `resend_http_503:internal_server_error`)
 * that is safe to store and log: it never contains addresses, bodies or provider free text.
 */
export class EmailSendError extends Error {
  constructor(
    readonly code: string,
    readonly permanent: boolean,
  ) {
    super(code);
    this.name = 'EmailSendError';
  }
}

export class TransientEmailError extends EmailSendError {
  constructor(code: string) {
    super(code, false);
    this.name = 'TransientEmailError';
  }
}

export class PermanentEmailError extends EmailSendError {
  constructor(code: string) {
    super(code, true);
    this.name = 'PermanentEmailError';
  }
}

/** Reduces arbitrary text to a safe identifier fragment for error codes. */
export function errorToken(value: unknown, fallback = 'unknown'): string {
  const token = String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return token || fallback;
}
