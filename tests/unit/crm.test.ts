import { describe, expect, it } from 'vitest';
import { crmPayload } from '@/modules/crm/schema';

const id = '11111111-1111-4111-8111-111111111111';

describe('CRM validation', () => {
  it('requires a reason for lost leads', () => {
    expect(crmPayload.safeParse({ op: 'lose', leadId: id, version: 1, reason: '' }).success).toBe(false);
    expect(crmPayload.safeParse({ op: 'lose', leadId: id, version: 1, reason: 'Declined' }).success).toBe(
      true,
    );
  });
  it('requires a positive record version', () => {
    expect(crmPayload.safeParse({ op: 'move', leadId: id, version: 0, stageId: id }).success).toBe(false);
  });
  it('requires timezone-aware follow-up dates', () => {
    const data = { op: 'followup', leadId: id, title: 'Call back' };
    expect(crmPayload.safeParse({ ...data, dueAt: '2026-12-02T10:00:00' }).success).toBe(false);
    expect(crmPayload.safeParse({ ...data, dueAt: '2026-12-02T10:00:00+05:00' }).success).toBe(true);
  });
});
