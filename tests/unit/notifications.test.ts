import { describe, expect, it } from 'vitest';
import { notificationInput } from '@/modules/notifications/schema';
import { notificationHref } from '@/modules/notifications/service';

const id = '11111111-1111-4111-8111-111111111111';

describe('notification validation', () => {
  it('accepts personal notification state updates', () => {
    expect(
      notificationInput.safeParse({ tenant: 'elmwood-dental', payload: { op: 'read', notificationId: id } })
        .success,
    ).toBe(true);
    expect(
      notificationInput.safeParse({
        tenant: 'elmwood-dental',
        payload: { op: 'read', notificationId: 'invalid' },
      }).success,
    ).toBe(false);
  });
  it('rejects arbitrary publishing and invalid preference categories', () => {
    expect(
      notificationInput.safeParse({ tenant: 'elmwood-dental', payload: { op: 'publish', title: 'Test' } })
        .success,
    ).toBe(false);
    expect(
      notificationInput.safeParse({
        tenant: 'elmwood-dental',
        payload: { op: 'preference', category: 'unknown', enabled: true },
      }).success,
    ).toBe(false);
  });
  it('uses allowlisted internal targets', () => {
    expect(notificationHref('elmwood-dental', 'workforce', id)).toBe('/app/elmwood-dental/roster');
    expect(notificationHref('elmwood-dental', 'tasks', id)).toBe('/app/elmwood-dental/tasks?task=' + id);
    expect(notificationHref('elmwood-dental', '//external.example', id)).toBeNull();
    expect(notificationHref('../external', 'tasks', id)).toBeNull();
  });
});
