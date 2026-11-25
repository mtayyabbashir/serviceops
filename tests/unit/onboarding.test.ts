import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { platformErrorMessage } from '@/modules/platform/errors';
import {
  INDUSTRIES,
  identitySchema,
  isReservedBusinessName,
  operationsSchema,
  provisionSchema,
  rupeesToPaisa,
  splitOwnerName,
  starterSchema,
} from '@/modules/platform/onboarding';

const migration = readFileSync('supabase/migrations/20261125231524_feat008b_tenant_provisioning.sql', 'utf8');
const provisionBody = migration.slice(
  migration.indexOf('create function public.provision_tenant'),
  migration.indexOf('-- 6. Directory'),
);

const identity = {
  name: '  Lahore   Smile Studio ',
  industry: 'Dental Clinic',
  owner: 'Sana  Malik Khan',
  email: ' Owner@Example.PK ',
  phone: '',
};
const operations = {
  branch: 'Main Branch',
  city: 'Lahore',
  address: '',
  plan: 'growth',
  open: '09:00',
  close: '20:00',
};

describe('onboarding wizard (FEAT-008b)', () => {
  it('normalises identity input like the database', () => {
    const v = identitySchema.parse(identity);
    expect(v.name).toBe('Lahore Smile Studio');
    expect(v.email).toBe('owner@example.pk');
  });

  it('refuses reserved names, unknown industries and bad phones', () => {
    expect(isReservedBusinessName('Service-Ops Clinic')).toBe(true);
    expect(isReservedBusinessName('Lahore Smile Studio')).toBe(false);
    expect(identitySchema.safeParse({ ...identity, name: 'serviceops' }).success).toBe(false);
    expect(identitySchema.safeParse({ ...identity, industry: 'Casino' }).success).toBe(false);
    expect(identitySchema.safeParse({ ...identity, phone: 'call me' }).success).toBe(false);
    expect(identitySchema.safeParse({ ...identity, owner: 'Sana‮Malik' }).success).toBe(false);
  });

  it('requires closing after opening (BR-WF-06)', () => {
    expect(operationsSchema.safeParse(operations).success).toBe(true);
    const bad = operationsSchema.safeParse({ ...operations, open: '20:00', close: '09:00' });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.path).toEqual(['close']);
  });

  it('makes the starter service optional and validates it when present (FEAT-011 rules)', () => {
    expect(starterSchema.safeParse({ createService: false, resourceType: '' }).success).toBe(true);
    const ok = starterSchema.parse({
      createService: true,
      serviceName: 'Initial consultation',
      serviceDuration: '30',
      servicePrice: '3000.5',
      resourceType: 'Room',
    });
    expect(ok).toMatchObject({ serviceDuration: 30, servicePrice: 3000.5 });
    for (const bad of [
      { serviceDuration: '33' },
      { serviceDuration: '0' },
      { servicePrice: '-1' },
      { servicePrice: '1.234' },
    ])
      expect(
        starterSchema.safeParse({
          createService: true,
          serviceName: 'Consult',
          serviceDuration: '30',
          servicePrice: '100',
          resourceType: '',
          ...bad,
        }).success,
        JSON.stringify(bad),
      ).toBe(false);
    expect(starterSchema.safeParse({ createService: false, resourceType: 'Rocket' }).success).toBe(false);
  });

  it('needs a request id for idempotency', () => {
    const starter = { createService: false, resourceType: '' };
    expect(provisionSchema.safeParse({ identity, operations, starter }).success).toBe(false);
    expect(
      provisionSchema.safeParse({ requestId: crypto.randomUUID(), identity, operations, starter }).success,
    ).toBe(true);
  });

  it('splits the owner name and converts rupees to paisa', () => {
    expect(splitOwnerName(' Sana  Malik Khan ')).toEqual({ first: 'Sana', last: 'Malik Khan' });
    expect(splitOwnerName('Sana')).toEqual({ first: 'Sana', last: null });
    expect(rupeesToPaisa(3000)).toBe(300000);
    expect(rupeesToPaisa(19.99)).toBe(1999);
  });

  it('offers the same industries the database accepts', () => {
    for (const industry of INDUSTRIES) expect(migration).toContain(`'${industry}'`);
  });

  it('has user-facing text for every error key provision_tenant raises or the resend returns', () => {
    const raised = [...provisionBody.matchAll(/raise exception '([a-z_]+)'/g)].map((m) => m[1]!);
    const returned = [...migration.matchAll(/return '([a-z_]+)';/g)]
      .map((m) => m[1]!)
      .filter((k) => k !== 'resent');
    const keys = [...new Set([...raised, ...returned, 'invalid_resource_type', 'invalid_service_name'])];
    expect(keys.length).toBeGreaterThan(15);
    const fallback = platformErrorMessage('__unknown__');
    for (const key of keys) expect(platformErrorMessage(key), key).not.toBe(fallback);
  });
});
