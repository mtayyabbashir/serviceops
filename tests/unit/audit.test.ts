import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACTION_LABELS,
  AUDIT_CATEGORIES,
  actionLabel,
  actionsMatchingLabel,
  categoryOf,
} from '@/modules/audit/labels';
import {
  CSV_HEADER,
  abbreviate,
  actorDisplay,
  csvCell,
  csvTime,
  maskIp,
  metadataEntries,
  toCsv,
  toView,
  type AuditEventRow,
} from '@/modules/audit/present';
import { auditFilterSchema } from '@/modules/audit/schema';

const ROOT = join(__dirname, '..', '..');
const ACTION = /^[a-z_]+(\.[a-z_]+)+$/;

function files(dir: string, ext: RegExp): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p, ext);
    return ext.test(name) ? [p] : [];
  });
}

/** Every action string the code can record (TS helpers and SQL log_audit_event calls). */
function recordedActions(): Set<string> {
  const found = new Set<string>();
  for (const f of [...files(join(ROOT, 'src'), /\.tsx?$/), ...files(join(ROOT, 'scripts'), /\.m?[jt]s$/)]) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/(?:recordAuthEvent|recordAccessDenied)\(\s*(['`])([^'`]*)\1/g)) {
      const arg = m[2]!;
      if (m[1] === "'") {
        found.add(arg);
        continue;
      }
      // Template literal: `auth.${cond ? 'a.b' : 'c.d'}` -> auth.a.b, auth.c.d
      const t = /^([^$]*)\$\{([^}]*)\}(.*)$/.exec(arg);
      if (!t) {
        found.add(arg);
        continue;
      }
      for (const alt of t[2]!.matchAll(/'([^']+)'/g)) found.add(`${t[1]}${alt[1]}${t[3]}`);
    }
  }
  const sqlFiles = [
    ...files(join(ROOT, 'supabase', 'migrations'), /\.sql$/),
    join(ROOT, 'supabase', 'seed.sql'),
  ];
  for (const f of sqlFiles) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/log_audit_event\(([^,;]*)/g))
      for (const lit of m[1]!.matchAll(/'([^']+)'/g)) if (ACTION.test(lit[1]!)) found.add(lit[1]!);
  }
  return found;
}

describe('audit action labels', () => {
  it('finds the actions recorded in the code (scanner sanity check)', () => {
    const actions = recordedActions();
    for (const a of [
      'auth.login',
      'auth.email.change_verified',
      'role.created',
      'role.restored',
      'audit.exported',
      'access.role_change.denied',
    ])
      expect(actions).toContain(a);
  });

  it('has a human-readable label for every recorded action', () => {
    const missing = [...recordedActions()].filter((a) => !ACTION_LABELS[a]);
    expect(missing).toEqual([]);
  });

  it('every labelled action is a valid action code in a category', () => {
    for (const code of Object.keys(ACTION_LABELS)) {
      expect(code).toMatch(ACTION);
      expect(categoryOf(code), code).not.toBeNull();
    }
  });

  it('category prefixes are valid for the database filter', () => {
    for (const c of AUDIT_CATEGORIES)
      for (const p of c.prefixes) expect(p).toMatch(/^[a-z_]+(\.[a-z_]+)*\.$/);
  });

  it('falls back to a readable label for unknown actions and searches labels', () => {
    expect(actionLabel('invoice.payment_failed')).toBe('Invoice · payment failed');
    expect(actionsMatchingLabel('signed in')).toEqual(['auth.login']);
    expect(actionsMatchingLabel('  ')).toEqual([]);
  });
});

describe('audit masking and details', () => {
  it('masks IP addresses', () => {
    expect(maskIp('203.0.113.42')).toBe('203.0.113.•');
    expect(maskIp('203.0.113.42/32')).toBe('203.0.113.•');
    expect(maskIp('2001:db8:85a3::8a2e:370:7334')).toBe('2001:db8:85a3:•••');
    expect(maskIp(null)).toBe('—');
  });

  it('abbreviates email fingerprints and hides secret-looking values', () => {
    const entries = metadataEntries({
      email_hmac: 'a'.repeat(64),
      reason: 'invalid_credentials',
      access_token: 'abc',
      nested: { refresh_token: 'xyz', ip: '198.51.100.7' },
      note: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig',
    });
    expect(entries).toContainEqual({ label: 'Email fingerprint', value: 'aaaaaaaa…' });
    expect(entries).toContainEqual({ label: 'Reason', value: 'invalid_credentials' });
    expect(entries).toContainEqual({ label: 'Access token', value: '[hidden]' });
    expect(entries).toContainEqual({ label: 'Nested · Refresh token', value: '[hidden]' });
    expect(entries).toContainEqual({ label: 'Nested · IP address', value: '198.51.100.•' });
    expect(entries).toContainEqual({ label: 'Note', value: '[hidden]' });
    expect(JSON.stringify(entries)).not.toMatch(/xyz|abc|a{9}/);
  });

  it('flattens nested objects and arrays into key/value entries', () => {
    expect(
      metadataEntries({
        name: 'Lead',
        permissions: ['a.view', 'b.view'],
        previous: { version: 1 },
        truncated: false,
      }),
    ).toEqual([
      { label: 'Name', value: 'Lead' },
      { label: 'Permissions', value: 'a.view, b.view' },
      { label: 'Before · Version', value: '1' },
      { label: 'Truncated', value: 'No' },
    ]);
    expect(metadataEntries(null)).toEqual([]);
    expect(abbreviate('short')).toBe('short');
  });

  it('names actors: members, former members, system and platform', () => {
    const names = new Map([['u1', 'Hassan Malik']]);
    expect(actorDisplay({ actor_type: 'user', actor_user_id: 'u1', action: 'role.created' }, names)).toBe(
      'Hassan Malik',
    );
    expect(actorDisplay({ actor_type: 'user', actor_user_id: 'u2', action: 'role.created' }, names)).toBe(
      'Former member',
    );
    expect(actorDisplay({ actor_type: 'system', actor_user_id: null, action: 'role.created' }, names)).toBe(
      'System',
    );
    expect(actorDisplay({ actor_type: 'platform_admin', actor_user_id: 'u9', action: 'x.y' }, names)).toBe(
      'Platform',
    );
    expect(
      actorDisplay({ actor_type: 'user', actor_user_id: 'u9', action: 'platform.tenant.updated' }, names),
    ).toBe('Platform');
  });

  it('formats times in Asia/Karachi', () => {
    expect(csvTime('2026-11-25T19:30:00Z')).toBe('2026-11-26 00:30:00 PKT');
  });
});

describe('audit CSV', () => {
  it('quotes RFC 4180 special characters', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(42)).toBe('42');
  });

  it('neutralises spreadsheet formulas (= + - @ tab CR) with an apostrophe', () => {
    expect(csvCell('=HYPERLINK("http://x","y")')).toBe(`"'=HYPERLINK(""http://x"",""y"")"`);
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('-2+3')).toBe("'-2+3");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('\t=1')).toBe("'\t=1");
    expect(csvCell('a=b')).toBe('a=b');
  });

  it('builds a full document with masked values', () => {
    const row: AuditEventRow = {
      id: 7,
      occurred_at: '2026-11-25T10:00:00Z',
      actor_user_id: 'u1',
      actor_type: 'user',
      action: 'role.created',
      resource_type: 'role',
      resource_id: 'r1',
      outcome: 'success',
      request_id: null,
      ip: '203.0.113.9',
      metadata: { name: '=cmd|calc', email_hmac: 'f'.repeat(64) },
    };
    const csv = toCsv([row], new Map([['u1', 'Hassan Malik']]));
    expect(csv.startsWith('﻿' + CSV_HEADER.join(','))).toBe(true);
    const line = csv.split('\r\n')[1]!;
    expect(line).toBe(
      '2026-11-25 15:00:00 PKT,Hassan Malik,Created a role,role.created,Roles & permissions,Success,role · r1,203.0.113.•,Name: =cmd|calc; Email fingerprint: ffffffff…',
    );
    expect(csv).not.toContain('203.0.113.9');
    expect(toView(row, new Map()).actor).toBe('Former member');
  });
});

describe('audit filters', () => {
  it('drops invalid values instead of failing the page', () => {
    expect(
      auditFilterSchema.parse({
        from: '2026-13-40',
        outcome: 'maybe',
        category: 'roles',
        actor: 'nobody',
        q: '  role ',
      }),
    ).toEqual({
      from: undefined,
      to: undefined,
      category: 'roles',
      outcome: undefined,
      actor: undefined,
      q: 'role',
    });
  });

  it('swaps a reversed date range', () => {
    expect(auditFilterSchema.parse({ from: '2026-11-25', to: '2026-11-01' })).toMatchObject({
      from: '2026-11-01',
      to: '2026-11-25',
    });
  });
});
