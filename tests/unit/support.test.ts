import { describe, expect, it } from 'vitest';
import { supportPayload } from '@/modules/support/schema';
import { safeNextPath } from '@/lib/http/safe-redirect';

const id = '11111111-1111-4111-8111-111111111111';
describe('helpdesk command validation', () => {
  it('validates ticket creation', () => {
    const p = {
      op: 'create',
      slug: 'elmwood-dental',
      subject: 'Unable to book',
      category: 'technical',
      priority: 'high',
      body: 'Synthetic issue',
    };
    expect(supportPayload.safeParse(p).success).toBe(true);
    expect(supportPayload.safeParse({ ...p, priority: 'critical' }).success).toBe(false);
    expect(supportPayload.safeParse({ ...p, body: '' }).success).toBe(false);
  });
  it('rejects tenant internal notes and invalid ratings', () => {
    const p = { op: 'reply', ticketId: id, version: 1, side: 'tenant', body: 'Test', internal: true };
    expect(supportPayload.safeParse(p).success).toBe(false);
    expect(supportPayload.safeParse({ ...p, side: 'staff' }).success).toBe(true);
    expect(
      supportPayload.safeParse({
        op: 'rate',
        ticketId: id,
        version: 1,
        side: 'tenant',
        rating: 6,
        comment: '',
      }).success,
    ).toBe(false);
  });
  it('requires a valid SLA and safe return paths', () => {
    expect(
      supportPayload.safeParse({
        op: 'sla_save',
        priority: 'urgent',
        version: 1,
        responseMinutes: 30,
        resolutionMinutes: 10,
      }).success,
    ).toBe(false);
    expect(safeNextPath('/support-desk')).toBe('/support-desk');
    expect(safeNextPath('/helpdesk/elmwood-dental')).toBe('/helpdesk/elmwood-dental');
    expect(safeNextPath('/helpdesk/../platform')).toBe('/app');
  });
});
