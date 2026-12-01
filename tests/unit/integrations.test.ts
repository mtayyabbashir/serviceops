import { describe, expect, it } from 'vitest';
import { commandSchema, readResponse, deliveryList } from '@/modules/integrations/schema';

describe('integration contracts', () => {
  it('accepts only supported scopes, expiring keys and valid branch IDs', () => {
    const base = {
      op: 'key_create',
      name: 'Test key',
      branchId: '',
      scopes: ['branches.read'],
      expiresAt: '2027-01-01T00:00:00Z',
    };
    expect(commandSchema.safeParse(base).success).toBe(true);
    expect(commandSchema.safeParse({ ...base, scopes: ['customers.write'] }).success).toBe(false);
    expect(commandSchema.safeParse({ ...base, scopes: [] }).success).toBe(false);
    expect(commandSchema.safeParse({ ...base, expiresAt: 'tomorrow' }).success).toBe(false);
  });
  it('rejects unsafe URL formats and unsupported webhook events', () => {
    const base = {
      op: 'hook_create',
      name: 'Test',
      branchId: '',
      destination: 'https://example.invalid/events',
      events: ['appointment.created'],
    };
    expect(commandSchema.safeParse(base).success).toBe(true);
    for (const destination of [
      'http://example.invalid/events',
      'https://example.invalid:8080/events',
      'https://user@example.invalid/events',
      'https://example.invalid/events?secret=1',
    ])
      expect(commandSchema.safeParse({ ...base, destination }).success).toBe(false);
    expect(commandSchema.safeParse({ ...base, events: ['customer.created'] }).success).toBe(false);
  });
  it('validates API response and worker claims', () => {
    expect(readResponse.safeParse({ status: 200, data: [], next_cursor: null }).success).toBe(true);
    expect(deliveryList.safeParse([{ id: 'invalid' }]).success).toBe(false);
  });
});
