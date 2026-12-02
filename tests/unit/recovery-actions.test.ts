import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetPassword } from '@/modules/identity/recovery-actions';
import { RECOVERY_MESSAGES } from '@/modules/identity/recovery-schema';

const mocks = vi.hoisted(() => ({
  getClaims: vi.fn(),
  getSession: vi.fn(),
  rpc: vi.fn(),
  updateUser: vi.fn(),
  signOut: vi.fn(),
  recordAuthEvent: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    rpc: mocks.rpc,
    auth: {
      getClaims: mocks.getClaims,
      updateUser: mocks.updateUser,
      getSession: mocks.getSession,
      admin: { signOut: mocks.signOut },
    },
  }),
}));

vi.mock('@/modules/identity/security-events', () => ({
  recordAuthEvent: mocks.recordAuthEvent,
}));

vi.mock('next/navigation', () => ({
  redirect: (destination: string) => {
    throw new Error(destination);
  },
}));

const userId = '00000000-0000-4000-8000-000000000001';

function passwordForm() {
  const form = new FormData();
  form.set('password', 'A fresh password for this test');
  form.set('confirm', 'A fresh password for this test');
  return form;
}

describe('resetPassword', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getClaims.mockResolvedValue({
      data: {
        claims: { sub: userId, amr: [{ method: 'recovery', timestamp: Math.floor(Date.now() / 1000) }] },
      },
    });
    mocks.rpc.mockResolvedValue({ data: [{ has_verified_factor: false, aal: 'aal1' }], error: null });
    mocks.updateUser.mockResolvedValue({ error: null });
    mocks.getSession.mockResolvedValue({ data: { session: { access_token: 'session-token' } }, error: null });
    mocks.signOut.mockResolvedValue({ error: null });
  });

  it.each([
    { data: null, error: { code: 'unavailable' } },
    { data: [], error: null },
  ])('fails closed when assurance cannot be established', async (result) => {
    mocks.rpc.mockResolvedValue(result);

    await expect(resetPassword({}, passwordForm())).resolves.toEqual({
      error: RECOVERY_MESSAGES.unavailable,
    });
    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it('requires the second factor before changing the password', async () => {
    mocks.rpc.mockResolvedValue({ data: [{ has_verified_factor: true, aal: 'aal1' }], error: null });

    await expect(resetPassword({}, passwordForm())).rejects.toThrow('/login/mfa?next=%2Freset-password');
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it('redirects to the workspace after saving the password and revoking other sessions', async () => {
    await expect(resetPassword({}, passwordForm())).rejects.toThrow('/app');
    expect(mocks.signOut).toHaveBeenCalledWith('session-token', 'others');
    expect(mocks.recordAuthEvent).toHaveBeenCalledExactlyOnceWith('auth.password.reset', 'success', {
      userId,
    });
  });

  it('reports a saved password separately from a revocation error', async () => {
    mocks.signOut.mockResolvedValue({ error: { code: 'unexpected_failure' } });

    await expect(resetPassword({}, passwordForm())).resolves.toEqual({ savedWithSessionWarning: true });
    expect(mocks.updateUser).toHaveBeenCalledTimes(1);
    expect(mocks.recordAuthEvent).toHaveBeenCalledWith('auth.password.reset', 'success', { userId });
    expect(mocks.recordAuthEvent).toHaveBeenCalledWith('auth.password.session_revocation', 'failure', {
      userId,
      reason: 'unexpected_failure',
    });
  });
  it('reports an unconfirmed revocation when there is no session token', async () => {
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });

    await expect(resetPassword({}, passwordForm())).resolves.toEqual({ savedWithSessionWarning: true });
    expect(mocks.signOut).not.toHaveBeenCalled();
    expect(mocks.recordAuthEvent).toHaveBeenCalledWith('auth.password.session_revocation', 'failure', {
      userId,
      reason: 'session_unavailable',
    });
  });

  it('reports an unconfirmed revocation when the logout request rejects', async () => {
    mocks.signOut.mockRejectedValue(new Error('Network unavailable'));

    await expect(resetPassword({}, passwordForm())).resolves.toEqual({ savedWithSessionWarning: true });
    expect(mocks.recordAuthEvent).toHaveBeenCalledWith('auth.password.session_revocation', 'failure', {
      userId,
      reason: 'revocation_failed',
    });
  });
});
