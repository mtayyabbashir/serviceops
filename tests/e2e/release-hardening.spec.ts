import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { localClient, queryLocal } from './db';

test.describe('release hardening: local API and concurrency', () => {
  test.beforeEach(() => {
    test.skip(test.info().project.name !== 'desktop', 'API and database tests are independent of viewport');
  });

  test('privileged job routes reject unauthorized requests and are not cached', async ({ request }) => {
    for (const path of ['/api/jobs/email-outbox', '/api/jobs/integrations', '/api/jobs/whatsapp']) {
      const response = await request.post(path);
      expect(response.status(), path).toBe(401);
      expect(response.headers()['cache-control'], path).toContain('no-store');
    }
  });

  test('oversized email webhooks are rejected before verification', async ({ request }) => {
    const response = await request.post('/api/webhooks/resend', {
      data: 'x'.repeat(65537),
      headers: { 'content-type': 'application/json' },
    });
    expect(response.status()).toBe(413);
    expect(response.headers()['cache-control']).toBe('no-store');
  });

  test('parallel rate-limit reservations admit only the configured maximum', async () => {
    const key = 'release-hardening:' + randomUUID();
    const clients = await Promise.all(Array.from({ length: 8 }, () => localClient()));
    try {
      // Use a long fixed bucket to make the test independent of the minute boundary.
      const results = await Promise.all(
        clients.map((client) =>
          client.query<{ allowed: boolean }>('select public.check_rate_limit($1, 3, 86400) as allowed', [
            key,
          ]),
        ),
      );
      expect(results.filter((result) => result.rows[0]?.allowed === true)).toHaveLength(3);
      const [row] = await queryLocal<{ count: number }>(
        'select count from private.rate_limits where key = $1',
        [key],
      );
      expect(row?.count).toBe(8);
    } finally {
      await Promise.all(clients.map((client) => client.end()));
      await queryLocal('delete from private.rate_limits where key = $1', [key]);
    }
  });
});
