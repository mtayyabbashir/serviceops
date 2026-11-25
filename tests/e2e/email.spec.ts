import { createHmac } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { localClient, queryLocal } from './db';
import { E2E_CRON_SECRET, E2E_WEBHOOK_SECRET } from './email-secrets';
import { clearMailbox, countEmails, waitForEmail } from './mailpit';

/**
 * FEAT-007 end to end against the real local stack: outbox → worker route → Mailpit, Resend webhook
 * route (signature, replay, status), and SKIP LOCKED claiming across two database sessions. API-level,
 * so it runs in one Playwright project only. Never sends real email (Mailpit catches everything).
 */
const JOB = '/api/jobs/email-outbox';
const WEBHOOK = '/api/webhooks/resend';
const AUTH = { Authorization: `Bearer ${E2E_CRON_SECRET}` };

async function enqueue(type: string, to: string, variables: object, key: string) {
  const rows = await queryLocal<{ id: string }>('select public.email_enqueue($1, $2, $3::jsonb, $4) as id', [
    type,
    to,
    JSON.stringify(variables),
    key,
  ]);
  return rows[0]!.id;
}

function signed(body: string, opts: { id: string; timestamp?: number }) {
  const ts = String(opts.timestamp ?? Math.floor(Date.now() / 1000));
  const key = Buffer.from(E2E_WEBHOOK_SECRET.slice('whsec_'.length), 'base64');
  const signature = createHmac('sha256', key).update(`${opts.id}.${ts}.${body}`).digest('base64');
  return {
    'content-type': 'application/json',
    'svix-id': opts.id,
    'svix-timestamp': ts,
    'svix-signature': `v1,${signature}`,
  };
}

test.describe('email platform (FEAT-007)', () => {
  test.beforeEach(() => {
    test.skip(test.info().project.name !== 'desktop', 'API-level tests: one project is enough');
  });

  test('the outbox worker route requires the cron secret', async ({ request }) => {
    expect((await request.post(JOB)).status()).toBe(401);
    expect(
      (await request.get(JOB, { headers: { Authorization: 'Bearer wrong-secret-value' } })).status(),
    ).toBe(401);
    expect((await request.post(JOB, { headers: { Authorization: E2E_CRON_SECRET } })).status()).toBe(401);
  });

  test('a queued email is delivered to Mailpit once, escaped, and its variables are deleted', async ({
    request,
  }) => {
    const to = `outbox-${Date.now()}@serviceops.test`;
    await clearMailbox(to);
    const id = await enqueue(
      'system_notice',
      to,
      { heading: 'E2E outbox <check>', message: 'Hello & welcome\nsecond line' },
      `e2e:outbox:${Date.now()}`,
    );

    const res = await request.get(JOB, { headers: AUTH });
    expect(res.status()).toBe(200);
    expect((await res.json()).sent).toBeGreaterThanOrEqual(1);

    const mail = await waitForEmail(to, /E2E outbox/);
    expect(mail.Subject).toBe('E2E outbox <check>');
    expect(mail.HTML).toContain('E2E outbox &lt;check&gt;');
    expect(mail.HTML).toContain('Hello &amp; welcome<br />second line');
    expect(mail.Text).toContain('Hello & welcome\nsecond line');

    const [row] = await queryLocal<{ status: string; provider: string; attempts: number; payloads: number }>(
      `select status, provider, attempts,
              (select count(*)::int from private.email_payloads where message_id = $1) as payloads
         from public.email_messages where id = $1`,
      [id],
    );
    expect(row).toEqual({ status: 'sent', provider: 'mailpit', attempts: 1, payloads: 0 });

    // A second run finds nothing to send for this message.
    expect((await request.post(JOB, { headers: AUTH })).status()).toBe(200);
    expect(await countEmails(to)).toBe(1);
  });

  test('the invitation template is delivered with a link to this application', async ({
    request,
    baseURL,
  }) => {
    const to = `invitee-${Date.now()}@serviceops.test`;
    await clearMailbox(to);
    await enqueue(
      'invitation',
      to,
      {
        businessName: 'Elmwood Dental Studio',
        inviterName: 'Hassan Malik',
        roleName: 'Receptionist',
        acceptUrl: `${baseURL}/invite/accept?token=e2e-not-a-real-token`,
        expiresAt: '2026-12-02T10:00:00Z',
        personalMessage: 'See you <b>Monday</b>',
      },
      `e2e:invite:${Date.now()}`,
    );
    expect((await request.post(JOB, { headers: AUTH })).status()).toBe(200);
    const mail = await waitForEmail(to, /invited to join Elmwood Dental Studio/);
    expect(mail.HTML).toContain(`href="${baseURL}/invite/accept?token=e2e-not-a-real-token"`);
    expect(mail.HTML).toContain('See you &lt;b&gt;Monday&lt;/b&gt;');
    expect(mail.Text).toContain('expires on 2 December 2026 at 3:00 pm (Pakistan time)');
  });

  test('Resend webhooks: signature, replay protection and status update', async ({ request }) => {
    const stamp = Date.now();
    const id = await enqueue(
      'system_notice',
      `hook-${stamp}@serviceops.test`,
      { heading: 'h', message: 'm' },
      `e2e:hook:${stamp}`,
    );
    // Simulate a message the Resend provider accepted earlier.
    await queryLocal(
      "update public.email_messages set status = 'sent', provider = 'resend', provider_message_id = $2, sent_at = now() where id = $1",
      [id, `re_e2e_${stamp}`],
    );
    const body = JSON.stringify({
      type: 'email.delivered',
      created_at: new Date().toISOString(),
      data: { email_id: `re_e2e_${stamp}`, to: [`hook-${stamp}@serviceops.test`] },
    });
    const svixId = `msg_e2e_${stamp}`;

    const forged = { ...signed(body, { id: svixId }), 'svix-signature': 'v1,Zm9yZ2Vk' };
    expect((await request.post(WEBHOOK, { data: body, headers: forged })).status()).toBe(401);
    const tampered = signed(body, { id: svixId });
    expect(
      (
        await request.post(WEBHOOK, { data: body.replace('delivered', 'bounced'), headers: tampered })
      ).status(),
    ).toBe(401);
    const stale = signed(body, { id: svixId, timestamp: Math.floor(Date.now() / 1000) - 600 });
    expect((await request.post(WEBHOOK, { data: body, headers: stale })).status()).toBe(401);
    const [audit] = await queryLocal<{ rejected: number }>(
      "select count(*)::int as rejected from public.audit_events where action = 'email.webhook.rejected' and occurred_at > now() - interval '1 minute'",
    );
    expect(audit?.rejected).toBeGreaterThanOrEqual(3);
    expect((await queryLocal(`select 1 from public.email_events where svix_id = $1`, [svixId])).length).toBe(
      0,
    );

    const valid = signed(body, { id: svixId });
    expect((await request.post(WEBHOOK, { data: body, headers: valid })).status()).toBe(200);
    expect(
      (await request.post(WEBHOOK, { data: body, headers: signed(body, { id: svixId }) })).status(),
    ).toBe(200);
    const [row] = await queryLocal<{ status: string; events: number }>(
      `select status, (select count(*)::int from public.email_events where svix_id = $2) as events
         from public.email_messages where id = $1`,
      [id, svixId],
    );
    expect(row).toEqual({ status: 'delivered', events: 1 });
  });

  test('concurrent workers never claim the same message (FOR UPDATE SKIP LOCKED)', async () => {
    const stamp = Date.now();
    const id = await enqueue(
      'system_notice',
      `lock-${stamp}@serviceops.test`,
      { heading: 'h', message: 'm' },
      `e2e:lock:${stamp}`,
    );
    const holder = await localClient();
    const worker = await localClient();
    try {
      await worker.query("set statement_timeout = '5s'");
      await holder.query('begin');
      await holder.query('select id from public.email_messages where id = $1 for update', [id]);
      const first = await worker.query<{ id: string }>('select id from public.email_claim_batch(50, 60)');
      expect(first.rows.map((r) => r.id)).not.toContain(id);
      await holder.query('commit');
      const second = await worker.query<{ id: string }>('select id from public.email_claim_batch(50, 60)');
      expect(second.rows.map((r) => r.id)).toContain(id);
    } finally {
      await holder.query('rollback').catch(() => undefined);
      // Leave nothing leased behind for other runs.
      await worker.query(
        "update public.email_messages set status = 'failed', locked_until = null, last_error = 'e2e_cleanup' where id = $1",
        [id],
      );
      await holder.end();
      await worker.end();
    }
  });

  test('a webhook racing the worker is attached to its message (review MJ-2, advisory lock)', async () => {
    const stamp = Date.now();
    const providerId = `re_race_${stamp}`;
    const id = await enqueue(
      'system_notice',
      `race-${stamp}@serviceops.test`,
      { heading: 'h', message: 'm' },
      `e2e:race:${stamp}`,
    );
    // The worker has claimed the message (attempt 1) and the provider accepted it.
    await queryLocal(
      "update public.email_messages set status = 'processing', attempts = 1, locked_until = now() + interval '2 minutes' where id = $1",
      [id],
    );
    const worker = await localClient();
    const webhook = await localClient();
    try {
      await webhook.query("set statement_timeout = '10s'");
      await worker.query('begin');
      const marked = await worker.query<{ ok: boolean }>(
        "select public.email_mark_sent($1, 1, 'resend', $2) as ok",
        [id, providerId],
      );
      expect(marked.rows[0]?.ok).toBe(true);
      // The webhook arrives while the worker's transaction is still open: it must wait, not miss it.
      let settled = false;
      const pending = webhook
        .query<{
          outcome: string;
        }>("select public.email_record_event($1, 'email.delivered', now(), $2) as outcome", [
          `msg_race_${stamp}`,
          providerId,
        ])
        .finally(() => {
          settled = true;
        });
      await new Promise((r) => setTimeout(r, 500));
      expect(settled).toBe(false);
      await worker.query('commit');
      expect((await pending).rows[0]?.outcome).toBe('recorded');
      const [row] = await queryLocal<{ status: string; attached: boolean }>(
        `select m.status, (e.message_id = m.id) as attached
           from public.email_messages m join public.email_events e on e.svix_id = $2
          where m.id = $1`,
        [id, `msg_race_${stamp}`],
      );
      expect(row).toEqual({ status: 'delivered', attached: true });
    } finally {
      await worker.query('rollback').catch(() => undefined);
      await worker.end();
      await webhook.end();
    }
  });
});
