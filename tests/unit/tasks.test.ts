import { describe, expect, it } from 'vitest';
import { taskPayload } from '@/modules/tasks/schema';

const id = '11111111-1111-4111-8111-111111111111';

describe('task validation', () => {
  it('requires a reason to reject or cancel', () => {
    expect(taskPayload.safeParse({ op: 'reject', taskId: id, version: 1, note: '' }).success).toBe(false);
    expect(
      taskPayload.safeParse({ op: 'cancel', taskId: id, version: 1, note: 'No longer required' }).success,
    ).toBe(true);
  });
  it('requires a positive version for approval', () => {
    expect(taskPayload.safeParse({ op: 'approve', taskId: id, version: 0, note: '' }).success).toBe(false);
  });
});
