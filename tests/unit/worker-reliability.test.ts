import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  drainOutbox: vi.fn(),
  purgeExpired: vi.fn(),
  expireInvitations: vi.fn(),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createSupabaseAdminClient: () => ({ rpc: mocks.rpc }),
}));
vi.mock('@/modules/email/server', () => ({
  createOutboxRepository: () => ({ purgeExpired: mocks.purgeExpired }),
  createEmailService: () => ({ drainOutbox: mocks.drainOutbox }),
}));
vi.mock('@/modules/invitations/server', () => ({
  expireInvitations: mocks.expireInvitations,
}));

import { POST } from '@/app/api/jobs/email-outbox/route';
import { NextRequest } from 'next/server';

const secret = 'test-only-worker-secret-for-unit-tests';
function request(authorized = true) {
  return new NextRequest('http://localhost/api/jobs/email-outbox', {
    method: 'POST',
    headers: authorized ? { Authorization: 'Bearer ' + secret } : {},
  });
}

describe('scheduled worker failure reporting', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('CRON_SECRET', secret);
    vi.stubEnv('CAMPAIGN_EMAIL_ENABLED', 'false');
    mocks.rpc.mockResolvedValue({ data: 0, error: null });
    mocks.drainOutbox.mockResolvedValue({
      claimed: 0,
      sent: 0,
      retrying: 0,
      failed: 0,
      stale: 0,
      released: 0,
    });
    mocks.purgeExpired.mockResolvedValue(0);
    mocks.expireInvitations.mockResolvedValue(0);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('rejects unauthenticated requests before invoking privileged work', async () => {
    const res = await POST(request(false));
    expect(res.status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.drainOutbox).not.toHaveBeenCalled();
  });

  it('returns success for zero work when every enabled stage succeeds', async () => {
    const res = await POST(request());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, campaignsQueued: null, reportsQueued: 0 });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('reports partial failure and still executes remaining housekeeping', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.rpc.mockImplementation(async (name: string) =>
      name === 'report_dispatch_due' ? { error: { code: 'test_failure' } } : { data: 0, error: null },
    );
    mocks.purgeExpired.mockRejectedValue(new Error('synthetic failure'));
    const res = await POST(request());
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      ok: false,
      error: 'worker_partial_failure',
      failedStages: ['retention', 'reports'],
      workflowsProcessed: 0,
    });
    expect(mocks.expireInvitations).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith('workflow_process', { p_limit: 25 });
  });

  it('reports a failed enabled campaign dispatch rather than treating it as disabled', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('CAMPAIGN_EMAIL_ENABLED', 'true');
    mocks.rpc.mockImplementation(async (name: string) =>
      name === 'campaign_dispatch' ? { error: { code: 'test_failure' } } : { data: 0, error: null },
    );
    const res = await POST(request());
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, failedStages: ['campaigns'] });
  });
});
