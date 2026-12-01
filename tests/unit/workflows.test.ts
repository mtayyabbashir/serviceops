import { describe, expect, it } from 'vitest';
import { workflowInput } from '@/modules/workflows/schema';

const id = '11111111-1111-4111-8111-111111111111';
const base = {
  tenant: 'elmwood-dental',
  key: id,
  payload: {
    op: 'create',
    name: 'No-show follow-up',
    event: 'appointment.status_changed',
    eventValue: 'no_show',
    branchId: id,
    action: 'create_task',
    title: 'Contact customer',
    body: '',
    priority: 'high',
    assigneeId: id,
    delayMinutes: 30,
    dueHours: 24,
    requiresApproval: false,
    taskRequiresApproval: true,
  },
};
describe('workflow validation', () => {
  it('accepts a supported event and a branch-scoped task', () => {
    expect(workflowInput.safeParse(base).success).toBe(true);
  });
  it('rejects unsupported conditions, arbitrary actions and missing task branch', () => {
    for (const patch of [
      { eventValue: 'vip' },
      { action: 'execute_sql' },
      { branchId: '' },
      { delayMinutes: -1 },
    ]) {
      expect(workflowInput.safeParse({ ...base, payload: { ...base.payload, ...patch } }).success).toBe(
        false,
      );
    }
  });
  it('requires a rejection reason', () => {
    expect(
      workflowInput.safeParse({
        tenant: base.tenant,
        key: id,
        payload: { op: 'reject', runId: id, note: '' },
      }).success,
    ).toBe(false);
  });
});
