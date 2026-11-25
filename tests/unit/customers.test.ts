import { describe, expect, it } from 'vitest';
import { csvCell, customersToCsv, type CustomerExportRow } from '@/modules/customers/csv';
import { customerErrorMessage } from '@/modules/customers/errors';
import {
  formatPkPhone,
  maskPkPhone,
  normalizePkPhone,
  phoneQueryDigits,
  searchQueryKind,
} from '@/modules/customers/phone';
import { directorySearchFilter, parseWriteOutcome } from '@/modules/customers/repository';
import {
  anonymiseSchema,
  createCustomerSchema,
  inlineCustomerSchema,
  searchSchema,
} from '@/modules/customers/schema';
import { customerRef } from '@/modules/customers/types';

describe('Pakistani phone normalisation (BR-CU-02, D13-2)', () => {
  it.each([
    ['03001234567', '+923001234567'],
    ['0300-1234567', '+923001234567'],
    ['0300 123 4567', '+923001234567'],
    ['+92 300 1234567', '+923001234567'],
    ['+92-300-1234567', '+923001234567'],
    ['0092 300 1234567', '+923001234567'],
    ['923001234567', '+923001234567'],
    ['+92 0300 1234567', '+923001234567'],
    ['3001234567', '+923001234567'],
    ['(042) 35761234', '+924235761234'],
    ['051 1234567', '+92511234567'],
    ['92 42 1234567', '+92421234567'],
    ['٠٣٠٠١٢٣٤٥٦٧', '+923001234567'],
    ['۰۳۰۰ ۱۲۳۴۵۶۷', '+923001234567'],
  ])('%s → %s', (input, expected) => {
    expect(normalizePkPhone(input)).toBe(expected);
  });

  it.each([
    '',
    '   ',
    '12345',
    '0300123',
    '030012345678901',
    '+1 212 555 0100',
    '0044 20 7946 0958',
    '0300-123456a',
    '+92 0000 000000',
    '0300 1234567; drop table',
    '030012345',
    '+1 2345',
  ])('refuses %j', (input) => {
    expect(normalizePkPhone(input)).toBeNull();
  });

  it('formats and masks stored numbers like the database', () => {
    expect(formatPkPhone('+923001234567')).toBe('0300 1234567');
    expect(formatPkPhone('+924235761234')).toBe('04235761234');
    expect(formatPkPhone(null)).toBe('—');
    expect(maskPkPhone('+923001234567')).toBe('0300 *******');
    expect(maskPkPhone('+92511234567')).toBe('0511 ******');
    expect(maskPkPhone('not a phone')).toBe('—');
  });

  it('classifies minimal-search queries (complete number or 2 letters, review B1)', () => {
    expect(searchQueryKind('0300 1234567')).toBe('phone');
    expect(searchQueryKind('0300')).toBeNull();
    expect(searchQueryKind('0092')).toBeNull();
    expect(searchQueryKind('+9230')).toBeNull();
    expect(searchQueryKind('0300111000')).toBeNull();
    expect(searchQueryKind('Al')).toBe('name');
    expect(searchQueryKind('A1')).toBeNull();
    expect(searchQueryKind('x'.repeat(61))).toBeNull();
    expect(searchQueryKind('  ')).toBeNull();
  });

  it('derives directory phone digits from partial input', () => {
    expect(phoneQueryDigits('0300 12')).toBe('30012');
    expect(phoneQueryDigits('+92 300')).toBe('300');
    expect(phoneQueryDigits('0092300')).toBe('300');
    expect(phoneQueryDigits('03')).toBe('');
  });
});

describe('customer CSV export (formula-injection protection)', () => {
  it('neutralises spreadsheet formulas and quotes RFC 4180 specials', () => {
    expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvCell('+923001234567')).toBe("'+923001234567");
    expect(csvCell('-1')).toBe("'-1");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('\tcmd')).toBe("'\tcmd");
    expect(csvCell('Raza, Ali')).toBe('"Raza, Ali"');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(csvCell(null)).toBe('');
    expect(csvCell('Ali Raza')).toBe('Ali Raza');
    expect(csvCell('\u00A0=1+1')).toBe("'\u00A0=1+1");
    expect(csvCell('＝SUM(A1)')).toBe("'＝SUM(A1)");
  });

  it('writes a header and one line per customer with local phone and time', () => {
    const row: CustomerExportRow = {
      id: 'cccc0000-0000-4000-8000-000000000001',
      full_name: '=cmd|"/c calc"!A1',
      phone_e164: '+923001110001',
      email: 'ali@example.test',
      segment: 'vip',
      tags: ['Family plan', 'Referral'],
      marketing_opt_in: true,
      marketing_opt_in_at: '2026-11-25T09:05:00Z',
      preferred_branch: 'DHA Phase 5',
      status: 'active',
      created_at: '2026-01-02T19:30:00Z',
    };
    const csv = customersToCsv([row]);
    expect(csv.startsWith('﻿Customer ID,Name,Phone,')).toBe(true);
    const lines = csv.slice(1).trimEnd().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe(
      `cccc0000-0000-4000-8000-000000000001,"'=cmd|""/c calc""!A1",0300 1110001,ali@example.test,VIP,Family plan; Referral,Yes,2026-11-25 14:05 PKT,DHA Phase 5,active,2026-01-03 00:30 PKT`,
    );
  });
});

describe('customer input validation (Zod mirrors the database)', () => {
  const base = {
    tenant: 'elmwood-dental',
    name: '  Maha   Zafar ',
    phone: '0321-4445566',
    email: ' Maha@Example.TEST ',
    segment: 'vip',
    tags: 'Referral, Corporate, Referral,',
    notes: '  ',
    marketingOptIn: true,
    preferredBranchId: null,
  };

  it('normalises a valid customer', () => {
    const v = createCustomerSchema.parse(base);
    expect(v).toMatchObject({
      name: 'Maha Zafar',
      phone: '+923214445566',
      email: 'maha@example.test',
      tags: ['Referral', 'Corporate'],
      notes: null,
      confirmSharedPhone: false,
    });
  });

  it('refuses bad phone, email, name, segment and too many tags', () => {
    expect(createCustomerSchema.safeParse({ ...base, phone: '12345' }).success).toBe(false);
    expect(createCustomerSchema.safeParse({ ...base, email: 'nope' }).success).toBe(false);
    expect(createCustomerSchema.safeParse({ ...base, name: 'A' }).success).toBe(false);
    expect(createCustomerSchema.safeParse({ ...base, name: 'Ali\u0000Raza' }).success).toBe(false);
    expect(createCustomerSchema.safeParse({ ...base, segment: 'gold' }).success).toBe(false);
    expect(createCustomerSchema.safeParse({ ...base, name: 'Ali\u200BRaza' }).success).toBe(false);
    expect(createCustomerSchema.safeParse({ ...base, name: 'Ali\u202ERaza' }).success).toBe(false);
    expect(createCustomerSchema.safeParse({ ...base, name: 'علی\u200Cرضا' }).success).toBe(true);
    expect(createCustomerSchema.safeParse({ ...base, notes: 'a\u0007b' }).success).toBe(false);
    expect(createCustomerSchema.safeParse({ ...base, tags: 'a,b,c,d,e,f,g,h,i,j,k' }).success).toBe(false);
    expect(createCustomerSchema.safeParse({ ...base, tenant: '../x' }).success).toBe(false);
  });

  it('inline creation accepts only the prototype’s four fields', () => {
    const v = inlineCustomerSchema.parse({
      tenant: 'elmwood-dental',
      name: 'Ali Raza',
      phone: '+92 300 1110001',
      email: '',
      marketingOptIn: false,
      notes: 'ignored',
    });
    expect(v).toEqual({
      tenant: 'elmwood-dental',
      name: 'Ali Raza',
      phone: '+923001110001',
      email: null,
      marketingOptIn: false,
      confirmSharedPhone: false,
    });
  });

  it('search needs 4 digits or 2 letters; erasure needs the typed confirmation', () => {
    expect(searchSchema.safeParse({ tenant: 'elmwood-dental', query: '030' }).success).toBe(false);
    expect(searchSchema.safeParse({ tenant: 'elmwood-dental', query: '0300' }).success).toBe(false);
    expect(searchSchema.safeParse({ tenant: 'elmwood-dental', query: '03001234567' }).success).toBe(true);
    const erase = {
      tenant: 'elmwood-dental',
      customerId: 'cccc0000-0000-4000-8000-000000000001',
      version: 1,
    };
    expect(anonymiseSchema.safeParse({ ...erase, confirmation: 'anonymise' }).success).toBe(false);
    expect(anonymiseSchema.safeParse({ ...erase, confirmation: 'ANONYMISE' }).success).toBe(true);
  });
});

describe('customer repository helpers', () => {
  it('keeps directory search text inside the quoted PostgREST filter', () => {
    expect(directorySearchFilter('Ali')).toBe('full_name.ilike."*Ali*",email.ilike."*Ali*"');
    expect(directorySearchFilter('0300 111')).toBe(
      'full_name.ilike."*0300 111*",email.ilike."*0300 111*",phone_e164.like."*300111*"',
    );
    const hostile = directorySearchFilter('a",id.neq.0),(full_name.ilike.*%_');
    // quotes, commas, parentheses, * % and _ are removed: the value can't close the quoted filter
    expect(hostile).toBe(
      'full_name.ilike."*aid.neq.0fullname.ilike.*",email.ilike."*aid.neq.0fullname.ilike.*"',
    );
    expect(directorySearchFilter('  ')).toBeNull();
  });

  it('parses RPC outcomes and keeps only minimal match fields', () => {
    expect(
      parseWriteOutcome({
        status: 'phone_in_use',
        matches: [{ id: 'a', name: 'Ali Raza', phone_masked: '03*****0001', status: 'active', email: 'x' }],
      }),
    ).toEqual({
      status: 'phone_in_use',
      matches: [{ id: 'a', name: 'Ali Raza', phoneMasked: '03*****0001', status: 'active' }],
    });
    expect(
      parseWriteOutcome({
        status: 'created',
        customer: { id: 'b', name: 'Maha', phone_masked: '03*****5566' },
      }),
    ).toEqual({ status: 'created', customer: { id: 'b', name: 'Maha', phoneMasked: '03*****5566' } });
    expect(() => parseWriteOutcome({ status: 'weird' })).toThrow();
  });

  it('maps error keys to text and shows short references', () => {
    expect(customerErrorMessage('invalid_phone')).toMatch(/Pakistani phone number/);
    expect(customerErrorMessage('something_else')).toBe('Couldn’t complete the request. Please try again.');
    expect(customerRef('cccc0000-0000-4000-8000-000000000001')).toBe('C-00000001');
  });
});
