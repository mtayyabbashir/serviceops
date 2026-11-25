import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEYS,
  SLOT_MINUTES,
  branchSchema,
  businessProfileSchema,
  isMedicalIndustry,
  resolveSettings,
  tenantSettingsSchema,
} from '@/modules/settings/schema';
import { settingsErrorMessage } from '@/modules/settings/errors';

const migration = (() => {
  const file = readdirSync('supabase/migrations').find((f) => f.endsWith('_feat010_settings_branches.sql'));
  if (!file) throw new Error('FEAT-010 migration not found');
  return readFileSync(`supabase/migrations/${file}`, 'utf8');
})();

describe('settings keys and rules are shared with the database (FEAT-010)', () => {
  it('has exactly the SQL key list', () => {
    const block = migration.slice(
      migration.indexOf('-- BEGIN SETTINGS KEYS'),
      migration.indexOf('-- END SETTINGS KEYS'),
    );
    const sqlKeys = [...block.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(sqlKeys).toEqual([...SETTINGS_KEYS]);
  });

  it('uses the same slot sizes, defaults and medical industries as SQL', () => {
    expect(migration).toContain(`when 'slot_minutes' then n in (${SLOT_MINUTES.join(', ')})`);
    const defaults = migration.slice(
      migration.indexOf('jsonb_build_object(\n    '),
      migration.indexOf(');\n$$;'),
    );
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      const sqlValue = typeof value === 'string' ? `'${value}'` : String(value);
      expect(defaults).toContain(`'${key}', ${sqlValue}`);
    }
    for (const industry of ['Dental Clinic', 'Physiotherapy', 'Healthcare', 'Diagnostic Centre'])
      expect(isMedicalIndustry(industry)).toBe(true);
    expect(isMedicalIndustry('Beauty Salon')).toBe(false);
    expect(migration).toContain(
      "('dental clinic', 'aesthetic clinic', 'physiotherapy', 'medical clinic', 'diagnostic centre', 'healthcare')",
    );
  });
});

describe('tenantSettingsSchema', () => {
  const valid = { ...DEFAULT_SETTINGS };

  it('accepts a complete valid object', () => {
    expect(tenantSettingsSchema.safeParse(valid).success).toBe(true);
  });

  it('refuses unknown keys and missing keys', () => {
    expect(tenantSettingsSchema.safeParse({ ...valid, theme: 'dark' }).success).toBe(false);
    const missing: Record<string, unknown> = { ...valid };
    delete missing.lead_hours;
    expect(tenantSettingsSchema.safeParse(missing).success).toBe(false);
  });

  it.each([
    ['slot_minutes', 25],
    ['cancel_hours', -1],
    ['cancel_hours', 169],
    ['lead_hours', 1.5],
    ['lead_hours', '2'],
    ['deposit_percent', 101],
    ['default_daily_capacity', 0],
    ['max_extra_patients', 31],
    ['allow_online', 'yes'],
    ['default_opens_at', '9:00'],
    ['default_closes_at', '24:00'],
  ])('refuses %s = %j', (key, value) => {
    expect(tenantSettingsSchema.safeParse({ ...valid, [key]: value }).success).toBe(false);
  });

  it('accepts the boundaries', () => {
    for (const patch of [
      { cancel_hours: 0, lead_hours: 168 },
      { max_extra_patients: 0 },
      { max_extra_patients: 30 },
      { deposit_percent: 100, require_deposit: true },
      { slot_minutes: 10 },
      { slot_minutes: 60 },
    ])
      expect(tenantSettingsSchema.safeParse({ ...valid, ...patch }).success).toBe(true);
  });

  it('requires closing after opening and a percentage for required deposits', () => {
    const hours = tenantSettingsSchema.safeParse({
      ...valid,
      default_opens_at: '18:00',
      default_closes_at: '18:00',
    });
    expect(hours.success).toBe(false);
    expect(hours.error?.issues[0]?.path).toEqual(['default_closes_at']);
    const deposit = tenantSettingsSchema.safeParse({ ...valid, require_deposit: true, deposit_percent: 0 });
    expect(deposit.error?.issues[0]?.path).toEqual(['deposit_percent']);
  });
});

describe('resolveSettings', () => {
  it('fills missing keys with defaults and ignores unknown or invalid ones', () => {
    expect(resolveSettings({})).toEqual(DEFAULT_SETTINGS);
    expect(resolveSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(resolveSettings({ slot_minutes: 15, theme: 'dark', cancel_hours: 'x' })).toEqual({
      ...DEFAULT_SETTINGS,
      slot_minutes: 15,
    });
  });

  it('falls back to defaults when the stored combination is inconsistent', () => {
    expect(resolveSettings({ default_opens_at: '21:00' })).toEqual(DEFAULT_SETTINGS);
  });
});

describe('businessProfileSchema and branchSchema', () => {
  it('normalises and validates the business profile', () => {
    const ok = businessProfileSchema.parse({
      name: '  Elmwood   Dental ',
      contactPhone: '',
      contactEmail: 'hello@elmwood.test',
      address: ' Gulberg III, Lahore ',
    });
    expect(ok).toEqual({
      name: 'Elmwood Dental',
      contactPhone: null,
      contactEmail: 'hello@elmwood.test',
      address: 'Gulberg III, Lahore',
    });
    expect(
      businessProfileSchema.safeParse({ name: 'A', contactPhone: '', contactEmail: '', address: '' }).success,
    ).toBe(false);
    expect(
      businessProfileSchema.safeParse({
        name: 'Zero​Width',
        contactPhone: '',
        contactEmail: '',
        address: '',
      }).success,
    ).toBe(false);
    expect(
      businessProfileSchema.safeParse({
        name: 'Elmwood',
        contactPhone: 'call me',
        contactEmail: '',
        address: '',
      }).success,
    ).toBe(false);
    expect(
      businessProfileSchema.safeParse({
        name: 'Elmwood',
        contactPhone: '',
        contactEmail: 'nope',
        address: '',
      }).success,
    ).toBe(false);
  });

  it('reserves names that look like the platform and refuses hidden characters (review 3, 5)', () => {
    const base = { contactPhone: '', contactEmail: '', address: '' };
    expect(businessProfileSchema.safeParse({ ...base, name: 'Service-Ops Support' }).success).toBe(false);
    expect(businessProfileSchema.safeParse({ ...base, name: 'SERVICEOPS' }).success).toBe(false);
    expect(businessProfileSchema.safeParse({ ...base, name: 'Service Clinic' }).success).toBe(true);
    expect(
      businessProfileSchema.safeParse({ ...base, name: 'Elmwood', address: 'Main \u202eRoad, Lahore' })
        .success,
    ).toBe(false);
    expect(tenantSettingsSchema.safeParse({ ...DEFAULT_SETTINGS, slot_minutes: 30.5 }).success).toBe(false);
  });

  it('enforces BR-WF-06 on branches', () => {
    const base = {
      name: 'Gulberg',
      city: 'Lahore',
      address: '',
      phone: '042-30011002',
      opensAt: '10:00',
      closesAt: '20:00',
      status: 'active',
    };
    expect(branchSchema.safeParse(base).success).toBe(true);
    const bad = branchSchema.safeParse({ ...base, closesAt: '09:00' });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.path).toEqual(['closesAt']);
    expect(branchSchema.safeParse({ ...base, status: 'closed' }).success).toBe(false);
    expect(branchSchema.safeParse({ ...base, city: 'L' }).success).toBe(false);
  });

  it('maps every database error key to readable text', () => {
    for (const key of [
      'forbidden',
      'last_active_branch',
      'branch_name_taken',
      'business_name_taken',
      'version_conflict',
      'extended_shifts_medical_only',
    ])
      expect(settingsErrorMessage(key)).not.toMatch(/Couldn’t save/);
    expect(settingsErrorMessage('something_else')).toMatch(/Couldn’t save/);
    const hardening = readFileSync(
      `supabase/migrations/${readdirSync('supabase/migrations').find((f) => f.endsWith('_feat010_review_hardening.sql'))}`,
      'utf8',
    );
    for (const key of (migration + hardening).matchAll(/raise exception '([a-z_]+)'/g))
      expect(settingsErrorMessage(key[1]!)).not.toMatch(/Couldn’t save/);
  });
});
