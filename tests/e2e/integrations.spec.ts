import { expect, test } from '@playwright/test';

test('external API is disabled by default and the worker rejects unauthorized calls', async ({ request }) => {
  const r = await request.get('/api/v1/branches');
  expect(r.status()).toBe(503);
  const job = await request.get('/api/jobs/integrations');
  expect(job.status()).toBe(401);
});
