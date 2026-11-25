import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HIGH_PRIVILEGE, PERMISSIONS } from '@/modules/access/permissions';

// AC-002-14: the SQL catalogue (migrations) and the TypeScript catalogue must never drift. The base
// catalogue is in *_permission_catalogue_and_system_roles.sql; later migrations add codes in their own
// `-- BEGIN/END PERMISSION CATALOGUE` blocks (FEAT-010 onwards).
function catalogueBlocks(): string {
  const files = readdirSync('supabase/migrations')
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const blocks = files.flatMap((file) => {
    const sql = readFileSync(`supabase/migrations/${file}`, 'utf8');
    const start = sql.indexOf('-- BEGIN PERMISSION CATALOGUE');
    if (start < 0) return [];
    return [sql.slice(start, sql.indexOf('-- END PERMISSION CATALOGUE', start))];
  });
  if (blocks.length === 0) throw new Error('permission catalogue migration not found');
  return blocks.join('\n');
}

function sqlCatalogue() {
  const block = catalogueBlocks();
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
    const block = catalogueBlocks();
    const rowLines = block.split('\n').filter((l) => /^\s*\('/.test(l));
    expect(sql).toHaveLength(rowLines.length);
  });

  it('has no duplicate codes', () => {
    expect(new Set(sql.map((r) => r.code)).size).toBe(sql.length);
  });
});
