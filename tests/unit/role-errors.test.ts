import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { roleErrorMessage } from '@/modules/access/role-errors';

const migration = [
  'supabase/migrations/20261125132214_feat004_custom_roles.sql',
  'supabase/migrations/20261125134303_feat004_review_hardening.sql',
]
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n');
const raisedKeys = [...new Set([...migration.matchAll(/raise exception '([a-z_]+)'/g)].map((m) => m[1]!))];

describe('role RPC error messages (FEAT-004)', () => {
  it('has user-facing text for every error key the database raises', () => {
    expect(raisedKeys.length).toBeGreaterThan(10);
    const fallback = roleErrorMessage('__unknown__');
    for (const key of raisedKeys) expect(roleErrorMessage(key), key).not.toBe(fallback);
  });

  it('includes the assignment count when a role is still in use', () => {
    expect(roleErrorMessage('role_in_use', '3')).toContain('assigned to 3 people');
    expect(roleErrorMessage('role_in_use', '1')).toContain('assigned to 1 person');
    expect(roleErrorMessage('role_in_use', 'x; drop')).not.toContain('drop');
  });

  it('never echoes unknown database messages to the user', () => {
    expect(roleErrorMessage('duplicate key value violates unique constraint "x"')).toBe(
      'Couldn’t save the role. Please try again.',
    );
  });
});

describe('role name normalisation mirrors the database (review m1)', () => {
  it('collapses Unicode spaces and refuses invisible characters', async () => {
    const { normalizeRoleName } = await import('@/modules/access/role-name');
    expect(normalizeRoleName('  Front   Desk　Lead ')).toBe('Front Desk Lead');
    expect(normalizeRoleName('Business Admin​')).toBeNull();
    expect(normalizeRoleName('Business Admin\t')).toBeNull();
    expect(normalizeRoleName('Receptionist')).toBe('Receptionist');
  });
});
