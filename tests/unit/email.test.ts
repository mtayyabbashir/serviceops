import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseEmailEnv } from '@/lib/env/email';
import { createEmailProvider } from '@/modules/email/provider-factory';
import { ConsoleProvider } from '@/modules/email/providers/console';
import { FakeProvider } from '@/modules/email/providers/fake';
import { MailpitProvider } from '@/modules/email/providers/mailpit';
import { RESEND_API_URL, ResendProvider } from '@/modules/email/providers/resend';
import {
  isEmptyPolicy,
  isRecipientAllowed,
  maskEmail,
  parseAllowList,
  parseMailbox,
} from '@/modules/email/recipients';
import {
  EmailConfigurationError,
  EmailService,
  EnqueueError,
  type ClaimedEmail,
  type EnqueueInput,
  type OutboxRepository,
} from '@/modules/email/service';
import { constantTimeEqual, isAuthorizedCronRequest, verifySvixSignature } from '@/modules/email/signatures';
import {
  escapeHtml,
  formatKarachiDateTime,
  renderTemplate,
  TemplateRenderError,
} from '@/modules/email/templates';
import { PermanentEmailError, TransientEmailError, type EmailSendError } from '@/modules/email/types';
import { RejectionSampler } from '@/modules/email/rejection-sampler';
import { parseResendEvent } from '@/modules/email/webhook';

const CTX = { appUrl: 'https://app.example.test', supportEmail: 'help@example.test' };
const INVITE = {
  businessName: 'Elmwood Dental Studio',
  inviterName: 'Hassan Malik',
  roleName: 'Receptionist',
  acceptUrl: 'https://app.example.test/invite/accept?token=abc123',
  expiresAt: '2026-12-02T10:00:00Z',
};

// Templates ------------------------------------------------------------------------------------
describe('email templates', () => {
  it('escapes HTML special characters', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  });

  it('escapes every interpolated value in the system notice', () => {
    const r = renderTemplate(
      'system_notice',
      1,
      { heading: 'Hi <b>there</b>', message: 'Line 1\n<script>alert(1)</script>', businessName: 'A & B' },
      CTX,
    );
    expect(r.html).not.toContain('<script>');
    expect(r.html).not.toContain('<b>there</b>');
    expect(r.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(r.html).toContain('Line 1<br />');
    expect(r.html).toContain('A &amp; B');
    expect(r.text).toContain('<script>alert(1)</script>'); // plain text is not HTML
    expect(r.subject).toBe('Hi <b>there</b>');
  });

  it('refuses control characters in single-line values (subject header injection)', () => {
    expect(() =>
      renderTemplate('system_notice', 1, { heading: 'Hello\r\nBcc: victim@example.test', message: 'x' }, CTX),
    ).toThrow(TemplateRenderError);
  });

  it('renders the invitation with an escaped personal message and a link to this app only', () => {
    const r = renderTemplate(
      'invitation',
      1,
      { ...INVITE, recipientFirstName: 'Sana', personalMessage: 'Welcome!\n<img src=x onerror=alert(1)>' },
      CTX,
    );
    expect(r.subject).toBe("You're invited to join Elmwood Dental Studio on ServiceOps");
    expect(r.html).toContain('href="https://app.example.test/invite/accept?token=abc123"');
    expect(r.html).not.toContain('<img');
    expect(r.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(r.html).toContain('will never ask for your password');
    expect(r.text).toContain('Accept the invitation: https://app.example.test/invite/accept?token=abc123');
    expect(r.text).toContain('2 December 2026');
    expect(r.text).toContain('Hello Sana,');
  });

  it('escapes the link in attributes', () => {
    const r = renderTemplate(
      'invitation',
      1,
      { ...INVITE, acceptUrl: 'https://app.example.test/a?x="><script>' },
      CTX,
    );
    expect(r.html).not.toContain('"><script>');
  });

  it('refuses invitation links to another origin or scheme', () => {
    expect(() =>
      renderTemplate('invitation', 1, { ...INVITE, acceptUrl: 'https://evil.example/accept' }, CTX),
    ).toThrow(TemplateRenderError);
    expect(() =>
      renderTemplate('invitation', 1, { ...INVITE, acceptUrl: 'javascript:alert(1)' }, CTX),
    ).toThrow(TemplateRenderError);
  });

  it('fails on missing variables, unknown templates and unknown versions', () => {
    const { businessName: _omit, ...missing } = INVITE;
    void _omit;
    expect(() => renderTemplate('invitation', 1, missing, CTX)).toThrow('invalid_variables');
    expect(() => renderTemplate('welcome', 1, {}, CTX)).toThrow('unknown_template');
    expect(() => renderTemplate('invitation', 2, INVITE, CTX)).toThrow('unsupported_template_version');
  });

  it('formats times in Pakistan time', () => {
    expect(formatKarachiDateTime('2026-12-02T10:00:00Z')).toBe('2 December 2026 at 3:00 pm (Pakistan time)');
  });
});

// Recipients -----------------------------------------------------------------------------------
describe('recipient allow-list', () => {
  it('allows nobody when empty (fail closed)', () => {
    expect(isRecipientAllowed('qa@resend.dev', parseAllowList(''))).toBe(false);
    expect(isRecipientAllowed('qa@resend.dev', parseAllowList(undefined))).toBe(false);
  });
  it('matches domain wildcards and exact addresses, case-insensitively', () => {
    const policy = parseAllowList(' *@Resend.dev , QA@Example.com ');
    expect(isRecipientAllowed('delivered@resend.dev', policy)).toBe(true);
    expect(isRecipientAllowed('qa@example.com', policy)).toBe(true);
    expect(isRecipientAllowed('other@example.com', policy)).toBe(false);
    expect(isRecipientAllowed('x@sub.resend.dev', policy)).toBe(false);
    expect(isRecipientAllowed('x@resend.dev.evil.test', policy)).toBe(false);
  });
  it('allows everyone only through the explicit switch; a bare * and malformed patterns are ignored', () => {
    expect(isRecipientAllowed('anyone@anywhere.test', parseAllowList('', true))).toBe(true);
    expect(isRecipientAllowed('anyone@anywhere.test', parseAllowList('*'))).toBe(false);
    expect(isEmptyPolicy(parseAllowList('*'))).toBe(true);
    const odd = parseAllowList('*.example.com,@example.com,*@,foo');
    expect(odd.allowAll).toBe(false);
    expect(isRecipientAllowed('a@example.com', odd)).toBe(false);
  });
  it('parses sender mailboxes and refuses header injection', () => {
    expect(parseMailbox('ServiceOps <No-Reply@notify.example.com>')).toEqual({
      email: 'no-reply@notify.example.com',
      name: 'ServiceOps',
    });
    expect(parseMailbox('ops@example.com')).toEqual({ email: 'ops@example.com' });
    expect(parseMailbox('ServiceOps <a@example.com>\r\nBcc: x@example.com')).toBeNull();
    expect(parseMailbox('a@example.com, b@example.com')).toBeNull();
    expect(parseMailbox('"Service Ops" <ops@example.com>')).toEqual({
      email: 'ops@example.com',
      name: 'Service Ops',
    });
    expect(parseMailbox('A <b> <ops@example.com>')).toBeNull();
    expect(parseMailbox('<ops@example.com')).toBeNull();
  });
  it('parses long hostile input in linear time (CodeQL js/polynomial-redos)', () => {
    const started = performance.now();
    expect(parseMailbox(`${' '.repeat(500)}x`)).toBeNull();
    expect(parseMailbox(`"${' '.repeat(100_000)}<a@example.com>`)).toBeNull();
    expect(performance.now() - started).toBeLessThan(50);
  });
  it('masks addresses for logs', () => {
    expect(maskEmail('qa.person@example.com')).toBe('q***@example.com');
  });
});

// Provider selection -----------------------------------------------------------------------------
describe('provider selection', () => {
  it('creates the configured provider', () => {
    expect(
      createEmailProvider({ EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_test_key_value' }),
    ).toBeInstanceOf(ResendProvider);
    expect(createEmailProvider({ EMAIL_PROVIDER: 'mailpit' })).toBeInstanceOf(MailpitProvider);
    expect(createEmailProvider({ EMAIL_PROVIDER: 'console' })).toBeInstanceOf(ConsoleProvider);
    expect(createEmailProvider({ EMAIL_PROVIDER: 'fake' })).toBeInstanceOf(FakeProvider);
  });
  it('only resend delivers externally (the allow-list applies to it)', () => {
    expect(
      createEmailProvider({ EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_test_key_value' })
        .deliversExternally,
    ).toBe(true);
    expect(createEmailProvider({ EMAIL_PROVIDER: 'mailpit' }).deliversExternally).toBe(false);
  });
  it('refuses resend without a key and Mailpit on a non-loopback host', () => {
    expect(() => createEmailProvider({ EMAIL_PROVIDER: 'resend' })).toThrow(/RESEND_API_KEY/);
    expect(() =>
      createEmailProvider({ EMAIL_PROVIDER: 'mailpit', MAILPIT_URL: 'http://mail.example.com' }),
    ).toThrow(/loopback/);
  });
  it('refuses the local catcher and the test double on Vercel deployments', () => {
    const base = { VERCEL_ENV: 'preview' };
    expect(() => parseEmailEnv({ ...base, EMAIL_PROVIDER: 'mailpit' })).toThrow(/EMAIL_PROVIDER/);
    expect(() => parseEmailEnv({ ...base, EMAIL_PROVIDER: 'fake' })).toThrow(/EMAIL_PROVIDER/);
    expect(parseEmailEnv({ ...base, EMAIL_PROVIDER: 'console' }).EMAIL_PROVIDER).toBe('console');
  });
});

// Providers --------------------------------------------------------------------------------------
const MESSAGE = {
  from: { email: 'no-reply@notify.example.com', name: 'ServiceOps' },
  to: 'qa@resend.dev',
  replyTo: 'help@example.test',
  subject: 'Subject',
  html: '<p>secret link https://app.example.test/invite?token=abc</p>',
  text: 'secret link https://app.example.test/invite?token=abc',
};

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  return { calls, impl };
}

describe('Resend provider', () => {
  it('posts to the Resend API with the key, idempotency key and both bodies', async () => {
    const f = fakeFetch(200, { id: 're_123' });
    const result = await new ResendProvider('re_test_key_value', f.impl).send(MESSAGE, {
      idempotencyKey: 'msg-1',
    });
    expect(result).toEqual({ providerMessageId: 're_123' });
    expect(f.calls[0]!.url).toBe(RESEND_API_URL);
    const headers = f.calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer re_test_key_value');
    expect(headers['Idempotency-Key']).toBe('msg-1');
    const body = JSON.parse(String(f.calls[0]!.init.body));
    expect(body).toMatchObject({
      from: '"ServiceOps" <no-reply@notify.example.com>',
      to: ['qa@resend.dev'],
      reply_to: 'help@example.test',
      html: MESSAGE.html,
      text: MESSAGE.text,
    });
  });

  it('classifies errors without keeping provider free text', async () => {
    const send = (status: number, body: unknown) =>
      new ResendProvider('re_test_key_value', fakeFetch(status, body).impl).send(MESSAGE, {
        idempotencyKey: 'm',
      });
    await expect(send(429, { name: 'rate_limit_exceeded' })).rejects.toBeInstanceOf(TransientEmailError);
    await expect(send(503, {})).rejects.toBeInstanceOf(TransientEmailError);
    const permanent = await send(422, {
      name: 'validation_error',
      message: 'Invalid `to` field: qa@resend.dev',
    }).then(
      () => null,
      (e: EmailSendError) => e,
    );
    expect(permanent).toBeInstanceOf(PermanentEmailError);
    expect(permanent?.code).toBe('resend_http_422:validation_error');
    expect(permanent?.code).not.toContain('@');
    await expect(send(409, { name: 'invalid_idempotent_request' })).rejects.toBeInstanceOf(
      PermanentEmailError,
    );
    await expect(send(409, { name: 'concurrent_idempotent_requests' })).rejects.toBeInstanceOf(
      TransientEmailError,
    );
  });

  it('treats network failures as transient', async () => {
    const provider = new ResendProvider('re_test_key_value', async () => {
      throw new TypeError('fetch failed');
    });
    await expect(provider.send(MESSAGE, { idempotencyKey: 'm' })).rejects.toMatchObject({
      code: 'resend_network_error',
      permanent: false,
    });
  });
});

describe('Mailpit and console providers', () => {
  it('uses the Mailpit send API', async () => {
    const f = fakeFetch(200, { ID: 'abc' });
    const result = await new MailpitProvider('http://127.0.0.1:54324', f.impl).send(MESSAGE, {
      idempotencyKey: 'm',
    });
    expect(result.providerMessageId).toBe('mailpit:abc');
    expect(f.calls[0]!.url).toBe('http://127.0.0.1:54324/api/v1/send');
    expect(JSON.parse(String(f.calls[0]!.init.body))).toMatchObject({
      From: { Email: 'no-reply@notify.example.com', Name: 'ServiceOps' },
      To: [{ Email: 'qa@resend.dev' }],
      Subject: 'Subject',
    });
  });

  it('logs metadata only: no body, link, token or full address', async () => {
    const lines: string[] = [];
    await new ConsoleProvider((l) => lines.push(l)).send(MESSAGE, { idempotencyKey: 'msg-1' });
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain('token');
    expect(lines[0]).not.toContain('https://');
    expect(lines[0]).not.toContain('qa@resend.dev');
    expect(lines[0]).toContain('q***@resend.dev');
  });
});

// Signatures ---------------------------------------------------------------------------------------
const WEBHOOK_SECRET = `whsec_${Buffer.from('unit-test-webhook-key-not-real').toString('base64')}`;
function sign(id: string, ts: string, body: string, secret = WEBHOOK_SECRET) {
  const key = Buffer.from(secret.slice('whsec_'.length), 'base64');
  return `v1,${createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest('base64')}`;
}

describe('Svix webhook verification', () => {
  const now = 1_790_000_000;
  const body = '{"type":"email.delivered","data":{"email_id":"re_1"}}';
  const base = { id: 'msg_1', timestamp: String(now), body, secret: WEBHOOK_SECRET, nowSeconds: now };

  it('accepts a valid signature', () => {
    expect(verifySvixSignature({ ...base, signature: sign('msg_1', String(now), body) })).toEqual({
      ok: true,
    });
  });
  it('matches the published Svix test vector', () => {
    expect(
      verifySvixSignature({
        id: 'msg_p5jXN8AQM9LWM0D4loKWxJek',
        timestamp: '1614265330',
        body: '{"test": 2432232314}',
        signature: 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
        secret: 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw',
        nowSeconds: 1614265330,
      }),
    ).toEqual({ ok: true });
  });
  it('accepts any valid signature in a rotated list', () => {
    const header = `v1,AAAA ${sign('msg_1', String(now), body)} v2,ignored`;
    expect(verifySvixSignature({ ...base, signature: header }).ok).toBe(true);
  });
  it('rejects a tampered body, id or timestamp', () => {
    const signature = sign('msg_1', String(now), body);
    expect(verifySvixSignature({ ...base, body: body.replace('delivered', 'bounced'), signature })).toEqual({
      ok: false,
      reason: 'invalid_signature',
    });
    expect(verifySvixSignature({ ...base, id: 'msg_2', signature }).ok).toBe(false);
    expect(verifySvixSignature({ ...base, timestamp: String(now + 1), signature }).ok).toBe(false);
  });
  it('rejects a signature made with another secret', () => {
    const other = `whsec_${Buffer.from('another-key').toString('base64')}`;
    expect(verifySvixSignature({ ...base, signature: sign('msg_1', String(now), body, other) }).ok).toBe(
      false,
    );
  });
  it('rejects timestamps older (or newer) than 5 minutes', () => {
    const old = String(now - 301);
    expect(verifySvixSignature({ ...base, timestamp: old, signature: sign('msg_1', old, body) })).toEqual({
      ok: false,
      reason: 'stale_timestamp',
    });
    const future = String(now + 301);
    expect(
      verifySvixSignature({ ...base, timestamp: future, signature: sign('msg_1', future, body) }).ok,
    ).toBe(false);
    const edge = String(now - 300);
    expect(verifySvixSignature({ ...base, timestamp: edge, signature: sign('msg_1', edge, body) }).ok).toBe(
      true,
    );
  });
  it('rejects missing headers and an unconfigured secret', () => {
    expect(verifySvixSignature({ ...base, signature: null })).toEqual({
      ok: false,
      reason: 'missing_headers',
    });
    expect(
      verifySvixSignature({ ...base, signature: sign('msg_1', String(now), body), secret: undefined }),
    ).toEqual({
      ok: false,
      reason: 'not_configured',
    });
    expect(verifySvixSignature({ ...base, signature: 'v1,x', secret: 'plain-secret' })).toEqual({
      ok: false,
      reason: 'not_configured',
    });
  });
});

describe('cron authorization', () => {
  const secret = 'c'.repeat(40);
  it('accepts exactly `Bearer <CRON_SECRET>`', () => {
    expect(isAuthorizedCronRequest(`Bearer ${secret}`, secret)).toBe(true);
  });
  it('rejects wrong, missing or partial credentials', () => {
    expect(isAuthorizedCronRequest(`Bearer ${'d'.repeat(40)}`, secret)).toBe(false);
    expect(isAuthorizedCronRequest(secret, secret)).toBe(false);
    expect(isAuthorizedCronRequest(`Bearer ${secret.slice(0, 39)}`, secret)).toBe(false);
    expect(isAuthorizedCronRequest(null, secret)).toBe(false);
  });
  it('refuses everything when no (or a short) secret is configured', () => {
    expect(isAuthorizedCronRequest('Bearer ', undefined)).toBe(false);
    expect(isAuthorizedCronRequest('Bearer short', 'short')).toBe(false);
  });
  it('compares strings of different lengths safely', () => {
    expect(constantTimeEqual('a', 'a')).toBe(true);
    expect(constantTimeEqual('a', 'ab')).toBe(false);
  });
});

// Webhook payload --------------------------------------------------------------------------------
describe('Resend event parsing', () => {
  it('keeps only what the status model needs', () => {
    const event = parseResendEvent(
      JSON.stringify({
        type: 'email.bounced',
        created_at: '2026-11-25T10:00:00.000Z',
        data: { email_id: 're_1', to: ['QA@Resend.dev'], subject: 'secret', bounce: { type: 'Permanent' } },
      }),
    );
    expect(event).toEqual({
      type: 'email.bounced',
      occurredAt: '2026-11-25T10:00:00.000Z',
      providerMessageId: 're_1',
      recipient: 'qa@resend.dev',
      bounceType: 'Permanent',
    });
  });
  it('rejects malformed payloads', () => {
    expect(parseResendEvent('not json')).toBeNull();
    expect(parseResendEvent(JSON.stringify({ type: 'DROP TABLE' }))).toBeNull();
  });
});

// EmailService (fake provider + in-memory outbox) ---------------------------------------------------
class MemoryOutbox implements OutboxRepository {
  enqueued: EnqueueInput[] = [];
  queue: ClaimedEmail[] = [];
  sent: { id: string; provider: string; providerMessageId: string }[] = [];
  failed: { id: string; code: string; permanent: boolean }[] = [];
  failMarkSent = false;
  failMarkFailed = false;
  released: string[] = [];

  async enqueue(input: EnqueueInput) {
    this.enqueued.push(input);
    const id = `m${this.enqueued.length}`;
    this.queue.push({
      id,
      type: input.type,
      templateVersion: input.templateVersion,
      recipient: input.recipient,
      variables: input.variables,
      attempt: 0,
      tenantId: input.tenantId ?? null,
    });
    return id;
  }
  async claimBatch(limit: number) {
    return this.queue.splice(0, limit).map((m) => ({ ...m, attempt: m.attempt + 1 }));
  }
  async markSent(id: string, _attempt: number, provider: string, providerMessageId: string) {
    if (this.failMarkSent) throw new Error('db down');
    this.sent.push({ id, provider, providerMessageId });
    return true;
  }
  async markFailed(id: string, _attempt: number, code: string, permanent: boolean) {
    if (this.failMarkFailed) throw new Error('db down');
    this.failed.push({ id, code, permanent });
    return permanent ? 'failed' : 'queued';
  }
  async releaseClaim(id: string) {
    this.released.push(id);
    return true;
  }
}

function service(opts: { allow?: string; external?: boolean; now?: () => number } = {}) {
  const provider = new FakeProvider(opts.external ?? false);
  const repository = new MemoryOutbox();
  const svc = new EmailService({
    provider,
    repository,
    from: { email: 'no-reply@notify.example.com', name: 'ServiceOps' },
    replyTo: 'help@example.test',
    recipientPolicy: parseAllowList(opts.allow ?? ''),
    renderContext: CTX,
    now: opts.now,
  });
  return { provider, repository, svc };
}

describe('EmailService', () => {
  it('enqueues validated messages without rendering them into storage', async () => {
    const { repository, svc } = service();
    const id = await svc.enqueue({
      type: 'invitation',
      to: ' Invitee@Example.test ',
      variables: INVITE,
      idempotencyKey: 'invitation:1:send:1',
      tenantId: 't1',
      related: { type: 'invitation', id: 'i1' },
    });
    expect(id).toBe('m1');
    expect(repository.enqueued[0]).toMatchObject({
      type: 'invitation',
      recipient: 'invitee@example.test',
      templateVersion: 1,
      relatedType: 'invitation',
      relatedId: 'i1',
    });
    expect(JSON.stringify(repository.enqueued[0])).not.toContain('<html');
  });

  it('refuses invalid recipients and variables at enqueue time', async () => {
    const { svc } = service();
    await expect(
      svc.enqueue({
        type: 'system_notice',
        to: 'a@b.test\r\nBcc: c@d.test',
        variables: { heading: 'h', message: 'm' },
        idempotencyKey: 'k-000001',
      }),
    ).rejects.toEqual(new EnqueueError('invalid_recipient'));
    await expect(
      svc.enqueue({
        type: 'system_notice',
        to: 'a@b.test',
        variables: { heading: '', message: 'm' },
        idempotencyKey: 'k-000002',
      }),
    ).rejects.toEqual(new EnqueueError('invalid_variables'));
  });

  it('delivers queued messages through the provider with the message id as idempotency key', async () => {
    const { provider, repository, svc } = service();
    await svc.enqueue({
      type: 'system_notice',
      to: 'qa@example.test',
      variables: { heading: 'Hello', message: 'Body' },
      idempotencyKey: 'k-000003',
    });
    const summary = await svc.drainOutbox();
    expect(summary).toEqual({ claimed: 1, sent: 1, retrying: 0, failed: 0, stale: 0, released: 0 });
    expect(provider.sent[0]).toMatchObject({
      idempotencyKey: 'm1',
      message: { to: 'qa@example.test', subject: 'Hello' },
    });
    expect(repository.sent).toEqual([{ id: 'm1', provider: 'fake', providerMessageId: 'fake-1' }]);
  });

  it('requeues transient errors and fails permanent ones', async () => {
    const { provider, repository, svc } = service();
    for (const k of ['k-000004', 'k-000005'])
      await svc.enqueue({
        type: 'system_notice',
        to: 'qa@example.test',
        variables: { heading: 'h', message: 'm' },
        idempotencyKey: k,
      });
    provider.failNext(
      new TransientEmailError('resend_http_503:x'),
      new PermanentEmailError('resend_http_422:y'),
    );
    const summary = await svc.drainOutbox();
    expect(summary).toMatchObject({ retrying: 1, failed: 1, sent: 0 });
    expect(repository.failed).toEqual([
      { id: 'm1', code: 'resend_http_503:x', permanent: false },
      { id: 'm2', code: 'resend_http_422:y', permanent: true },
    ]);
  });

  it('never sends to recipients outside the allow-list when the provider delivers externally', async () => {
    const { provider, repository, svc } = service({ external: true, allow: '*@resend.dev' });
    await svc.enqueue({
      type: 'system_notice',
      to: 'customer@gmail.test',
      variables: { heading: 'h', message: 'm' },
      idempotencyKey: 'k-000006',
    });
    await svc.enqueue({
      type: 'system_notice',
      to: 'delivered@resend.dev',
      variables: { heading: 'h', message: 'm' },
      idempotencyKey: 'k-000007',
    });
    await svc.drainOutbox();
    expect(provider.sent.map((s) => s.message.to)).toEqual(['delivered@resend.dev']);
    expect(repository.failed).toEqual([{ id: 'm1', code: 'recipient_not_allowed', permanent: true }]);
  });

  it('fails messages whose stored variables no longer render (no retry)', async () => {
    const { repository, svc } = service();
    repository.queue.push({
      id: 'x1',
      type: 'invitation',
      templateVersion: 1,
      recipient: 'a@b.test',
      variables: {},
      attempt: 0,
      tenantId: null,
    });
    await svc.drainOutbox();
    expect(repository.failed).toEqual([{ id: 'x1', code: 'template_invalid_variables', permanent: true }]);
  });

  it('does not report a failure when the provider accepted but recording failed', async () => {
    const { repository, svc } = service();
    repository.failMarkSent = true;
    await svc.enqueue({
      type: 'system_notice',
      to: 'qa@example.test',
      variables: { heading: 'h', message: 'm' },
      idempotencyKey: 'k-000008',
    });
    expect(await svc.drainOutbox()).toMatchObject({ sent: 0, stale: 1 });
    expect(repository.failed).toEqual([]);
  });

  it('handles at most maxMessages per run', async () => {
    const { svc } = service();
    for (let i = 0; i < 7; i++)
      await svc.enqueue({
        type: 'system_notice',
        to: 'qa@example.test',
        variables: { heading: 'h', message: 'm' },
        idempotencyKey: `k-limit-${i}`,
      });
    expect((await svc.drainOutbox({ maxMessages: 3, batchSize: 2 })).claimed).toBe(3);
  });

  it('refuses to drain (and leaves messages queued) when an external provider has an empty allow-list', async () => {
    const { provider, repository, svc } = service({ external: true, allow: '' });
    await svc.enqueue({
      type: 'system_notice',
      to: 'qa@resend.dev',
      variables: { heading: 'h', message: 'm' },
      idempotencyKey: 'k-cfg-01',
    });
    await expect(svc.drainOutbox()).rejects.toBeInstanceOf(EmailConfigurationError);
    expect(repository.queue).toHaveLength(1);
    expect(repository.failed).toEqual([]);
    expect(provider.sent).toEqual([]);
  });

  it('checks the deadline before every send and hands back what it did not send (MJ-1)', async () => {
    let t = 0;
    const { provider, repository, svc } = service({ now: () => t });
    for (let i = 0; i < 3; i++)
      await svc.enqueue({
        type: 'system_notice',
        to: 'qa@example.test',
        variables: { heading: 'h', message: 'm' },
        idempotencyKey: `k-deadline-${i}`,
      });
    const send = provider.send.bind(provider);
    provider.send = async (...args) => {
      t += 20_000; // each send takes 20 s of the 25 s budget
      return send(...args);
    };
    const summary = await svc.drainOutbox({ batchSize: 3 });
    expect(summary).toMatchObject({ claimed: 3, sent: 2, released: 1 });
    expect(repository.released).toEqual(['m3']);
  });

  it('keeps going when recording a failure hits a database error (MN-8)', async () => {
    const { provider, repository, svc } = service();
    repository.failMarkFailed = true;
    for (const k of ['k-mn8-001', 'k-mn8-002'])
      await svc.enqueue({
        type: 'system_notice',
        to: 'qa@example.test',
        variables: { heading: 'h', message: 'm' },
        idempotencyKey: k,
      });
    provider.failNext(new TransientEmailError('resend_http_503:x'));
    expect(await svc.drainOutbox()).toMatchObject({ claimed: 2, stale: 1, sent: 1 });
  });
});

describe('Stage 8 review fixes', () => {
  it('MN-4: refuses zero-width and bidi-override characters', () => {
    for (const ch of ['​', '‮', '⁦', '﻿']) {
      expect(() =>
        renderTemplate('invitation', 1, { ...INVITE, inviterName: `Hassan${ch}Malik` }, CTX),
      ).toThrow(TemplateRenderError);
      expect(() =>
        renderTemplate('invitation', 1, { ...INVITE, personalMessage: `Hi${ch} there` }, CTX),
      ).toThrow(TemplateRenderError);
    }
  });

  it('MN-4: refuses links in tenant-controlled names (D7-17)', () => {
    for (const businessName of ['Evil https://phish.example', 'Visit www.phish.example']) {
      expect(() => renderTemplate('invitation', 1, { ...INVITE, businessName }, CTX)).toThrow(
        TemplateRenderError,
      );
    }
    expect(
      renderTemplate('invitation', 1, { ...INVITE, businessName: 'Glow.pk Studio' }, CTX).subject,
    ).toContain('Glow.pk Studio');
  });

  it('MN-4: the real link comes first and every personal-message line is quoted in the text part', () => {
    const { text } = renderTemplate(
      'invitation',
      1,
      { ...INVITE, personalMessage: 'Welcome!\nAccept the invitation: https://phish.example/x' },
      CTX,
    );
    const lines = text.split('\n');
    const real = lines.indexOf(`Accept the invitation: ${INVITE.acceptUrl}`);
    expect(real).toBeGreaterThan(-1);
    expect(lines.indexOf('> Welcome!')).toBeGreaterThan(real);
    expect(lines).toContain('> Accept the invitation: https://phish.example/x');
    expect(lines.filter((l) => l.startsWith('Accept the invitation:'))).toHaveLength(1);
  });

  it('nit: subjects are cut by code point, never splitting an emoji', () => {
    const heading = 'a'.repeat(119) + '\u{1F600}';
    const { subject } = renderTemplate('system_notice', 1, { heading, message: 'm' }, CTX);
    expect(subject.endsWith('\u{1F600}')).toBe(true);
    expect(Array.from(subject).every((c) => c.length === 1 || c.codePointAt(0)! > 0xffff)).toBe(true);
  });

  it('nit: webhook recipients given as `Name <address>` are parsed', () => {
    const event = parseResendEvent(
      JSON.stringify({
        type: 'email.bounced',
        data: { email_id: 're_1', to: ['QA Person <QA@Resend.dev>'] },
      }),
    );
    expect(event?.recipient).toBe('qa@resend.dev');
  });

  it('MN-7: rejection audit is sampled per window', () => {
    let t = 0;
    const sampler = new RejectionSampler(2, 60_000, () => t);
    expect([sampler.allow(), sampler.allow(), sampler.allow()]).toEqual([true, true, false]);
    t = 60_000;
    expect(sampler.allow()).toBe(true);
  });
});
