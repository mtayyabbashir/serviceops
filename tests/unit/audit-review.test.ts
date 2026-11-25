import { beforeEach, describe, expect, it, vi } from 'vitest';
import { csvCell, isSecretKey, maskIp, maskIpsInText, metadataEntries } from '@/modules/audit/present';
import { auditFilterSchema } from '@/modules/audit/schema';

// FEAT-009 Stage 8 review (M1, M2, m2, m5): one test per reported case.

describe('M1: secret keys in any naming style', () => {
  it.each([
    'accessToken',
    'refreshToken',
    'newPassword',
    'clientSecret',
    'apiKey',
    'API_KEY',
    'x-auth-token',
    'Authorization',
    'sessionId',
    'otp_code',
    'privateKey',
    'passwd',
  ])('%s is hidden', (key) => {
    expect(isSecretKey(key)).toBe(true);
    expect(metadataEntries({ [key]: 'value-123' })[0]!.value).toBe('[hidden]');
  });
  it.each(['name', 'description', 'permissions', 'previous_version', 'role_id', 'reason', 'monkey'])(
    '%s is shown',
    (key) => {
      expect(isSecretKey(key)).toBe(false);
    },
  );
});

describe('M1: nested values are masked at every depth', () => {
  it('objects inside arrays are walked, not stringified', () => {
    const entries = metadataEntries({
      changes: [{ token: 'tok-1', password: 'pw-1', field: 'name' }, 'plain'],
    });
    expect(entries).toContainEqual({ label: 'Changes · #1 · Token', value: '[hidden]' });
    expect(entries).toContainEqual({ label: 'Changes · #1 · Password', value: '[hidden]' });
    expect(entries).toContainEqual({ label: 'Changes · #1 · Field', value: 'name' });
    expect(entries).toContainEqual({ label: 'Changes · #2', value: 'plain' });
    expect(JSON.stringify(entries)).not.toMatch(/tok-1|pw-1/);
  });
  it('very deep nesting stops with a placeholder', () => {
    let deep: Record<string, unknown> = { leaf: 'x' };
    for (let i = 0; i < 10; i++) deep = { level: deep };
    expect(JSON.stringify(metadataEntries(deep))).toContain('[nested]');
  });
});

describe('M1: IP addresses under any key, and as values', () => {
  it('ipAddress / x_forwarded_for / remoteAddr keys are masked (comma lists too)', () => {
    const entries = metadataEntries({
      ipAddress: '203.0.113.5',
      x_forwarded_for: '198.51.100.7, 2001:db8::1',
      remoteAddr: '192.0.2.44',
    });
    expect(entries.map((e) => e.value)).toEqual(['203.0.113.•', '198.51.100.•, 2001:db8:0:•••', '192.0.2.•']);
  });
  it('IP-looking values are masked whatever the key', () => {
    expect(metadataEntries({ note: 'from 203.0.113.9 via [2001:db8:1:2::7]' })[0]!.value).toBe(
      'from 203.0.113.• via 2001:db8:1:•••',
    );
    expect(maskIpsInText('client 2001:db8::abcd')).toBe('client 2001:db8:0:•••');
  });
  it('IPv4-mapped IPv6 never shows the full IPv4', () => {
    expect(maskIp('::ffff:203.0.113.5/128')).toBe('203.0.113.•');
    expect(maskIp('::ffff:cb00:7105')).toBe('203.0.113.•');
    expect(maskIp('::FFFF:198.51.100.200')).toBe('198.51.100.•');
  });
  it('compressed IPv6 is expanded before masking', () => {
    expect(maskIp('2001:db8::abcd')).toBe('2001:db8:0:•••');
    expect(maskIp('::1')).toBe('0:0:0:•••');
    expect(maskIp('2001:0db8:0000:0000:0000:ff00:0042:8329')).toBe('2001:db8:0:•••');
    expect(maskIp('fe80::1%eth0')).toBe('•••');
    expect(maskIp('not-an-ip')).toBe('•••');
  });
});

describe('m5: formula protection with leading whitespace and fullwidth forms', () => {
  it.each([' =1+1', '\n=1+1', '\r\n=1', '　=1', '＝1+1', '＋1', '－1', '＠SUM(A1)', ' \t@x'])(
    '%j is neutralised',
    (v) => {
      expect(csvCell(v).replace(/^"/, '').startsWith("'")).toBe(true);
    },
  );
  it('ordinary text is untouched', () => {
    expect(csvCell('Role = Lead')).toBe('Role = Lead');
  });
});

describe('m2: dates outside 2000-2100 are ignored', () => {
  it.each(['0000-01-01', '1999-12-31', '2101-01-01', '2026-02-30'])('%s', (d) => {
    expect(auditFilterSchema.parse({ from: d, to: d })).toMatchObject({ from: undefined, to: undefined });
  });
  it('accepts the boundaries', () => {
    expect(auditFilterSchema.parse({ from: '2000-01-01', to: '2100-12-31' })).toMatchObject({
      from: '2000-01-01',
      to: '2100-12-31',
    });
  });
});

// M2: the export action counts every attempt and throttles refusal logging --------------------------
const consumeAttempt = vi.fn<(key: string, max: number, window?: number) => Promise<boolean>>();
const recordAccessDenied = vi.fn();
const rpc = vi.fn();
vi.mock('@/modules/identity/security-events', () => ({
  consumeAttempt: (key: string, max: number, window?: number) => consumeAttempt(key, max, window),
}));
vi.mock('@/modules/access/audit', () => ({
  recordAccessDenied: (...a: unknown[]) => recordAccessDenied(...a),
}));
vi.mock('@/modules/tenancy/context', () => ({
  getWorkspace: async () => ({ tenant: { id: 't1', slug: 'elmwood-dental' } }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
    rpc: (...a: unknown[]) => rpc(...a),
  }),
}));

describe('M2: export attempts and refusals are throttled', () => {
  beforeEach(() => {
    consumeAttempt.mockReset();
    recordAccessDenied.mockReset();
    rpc.mockReset();
  });

  it('counts the attempt before calling the database', async () => {
    const { exportAuditCsv } = await import('@/modules/audit/actions');
    consumeAttempt.mockResolvedValue(true);
    rpc.mockResolvedValue({ data: [], error: null });
    expect((await exportAuditCsv({ tenant: 'elmwood-dental' })).ok).toBe(true);
    expect(consumeAttempt.mock.calls[0]![0]).toBe('audit:export:attempt:u1');
    expect(consumeAttempt.mock.invocationCallOrder[0]!).toBeLessThan(rpc.mock.invocationCallOrder[0]!);
  });

  it('refuses over the attempt limit without calling the database, and records it', async () => {
    const { exportAuditCsv } = await import('@/modules/audit/actions');
    consumeAttempt.mockImplementation(async (key) => !key.startsWith('audit:export:attempt:'));
    const res = await exportAuditCsv({ tenant: 'elmwood-dental' });
    expect(res.ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
    expect(recordAccessDenied).toHaveBeenCalledWith('access.audit_export.denied', 'u1', 't1', {
      reason: 'rate_limited',
    });
  });

  it('records a forbidden refusal only while the denial-log budget lasts', async () => {
    const { exportAuditCsv } = await import('@/modules/audit/actions');
    rpc.mockResolvedValue({ data: null, error: { message: 'forbidden' } });
    consumeAttempt.mockResolvedValue(true);
    await exportAuditCsv({ tenant: 'elmwood-dental' });
    expect(recordAccessDenied).toHaveBeenCalledTimes(1);
    consumeAttempt.mockImplementation(async (key) => !key.startsWith('audit:export:denial-log:'));
    await exportAuditCsv({ tenant: 'elmwood-dental' });
    expect(recordAccessDenied).toHaveBeenCalledTimes(1);
  });

  it('records database rate-limit refusals too', async () => {
    const { exportAuditCsv } = await import('@/modules/audit/actions');
    consumeAttempt.mockResolvedValue(true);
    rpc.mockResolvedValue({ data: null, error: { message: 'rate_limited' } });
    const res = await exportAuditCsv({ tenant: 'elmwood-dental' });
    expect(res.error).toMatch(/many times/);
    expect(recordAccessDenied).toHaveBeenCalledWith('access.audit_export.denied', 'u1', 't1', {
      reason: 'rate_limited',
    });
  });

  it('fails closed when the limiter is unavailable', async () => {
    const { exportAuditCsv } = await import('@/modules/audit/actions');
    consumeAttempt.mockRejectedValue(new Error('down'));
    const res = await exportAuditCsv({ tenant: 'elmwood-dental' });
    expect(res.ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
});
