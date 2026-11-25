import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HIGH_PRIVILEGE, PERMISSIONS } from '@/modules/access/permissions';

// AC-002-14: the SQL catalogue (migration) and the TypeScript catalogue must never drift.
function sqlCatalogue() {
  const file = readdirSync('supabase/migrations').find((f) =>
    f.endsWith('_permission_catalogue_and_system_roles.sql'),
  );
  if (!file) throw new Error('permission catalogue migration not found');
  const sql = readFileSync(`supabase/migrations/${file}`, 'utf8');
  const block = sql.slice(
    sql.indexOf('-- BEGIN PERMISSION CATALOGUE'),
    sql.indexOf('-- END PERMISSION CATALOGUE'),
  );
  const rows = [
    ...block.matchAll(/\('([a-z_.]+)',\s*'[a-z]+',\s*'(?:[^']|'')*',\s*(true|false),\s*'(tenant|branch)'\)/g),
  ];
  return rows.map(([, code, high]) => ({ code: code!, high: high === 'true' }));
}

describe('permission catalogue sync (SQL ↔ TypeScript)', () => {
  const sql = sqlCatalogue();

  it('contains exactly the same codes', () => {
    expect(sql.map((r) => r.code).sort()).toEqual([...PERMISSIONS].sort());
  });

  it('flags the same high-privilege permissions', () => {
    expect(
      sql
        .filter((r) => r.high)
        .map((r) => r.code)
        .sort(),
    ).toEqual([...HIGH_PRIVILEGE].sort());
  });

  it('parses every catalogue row (guards against a silently skipped row)', () => {
    const file = readdirSync('supabase/migrations').find((f) =>
      f.endsWith('_permission_catalogue_and_system_roles.sql'),
    )!;
    const sqlText = readFileSync(`supabase/migrations/${file}`, 'utf8');
    const block = sqlText.slice(
      sqlText.indexOf('-- BEGIN PERMISSION CATALOGUE'),
      sqlText.indexOf('-- END PERMISSION CATALOGUE'),
    );
    const rowLines = block.split('\n').filter((l) => /^\s*\('/.test(l));
    expect(sql).toHaveLength(rowLines.length);
  });

  it('has no duplicate codes', () => {
    expect(new Set(sql.map((r) => r.code)).size).toBe(sql.length);
  });
});
