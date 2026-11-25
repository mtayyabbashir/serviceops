import { describe, expect, it } from 'vitest';
import { catalogErrorMessage } from '@/modules/catalog/errors';
import { csvCell, toCsv } from '@/modules/catalog/csv';
import { MAX_PRICE_PAISA, paisaToRupeesInput, parseRupeesToPaisa } from '@/modules/catalog/money';
import { saveResourceSchema, saveServiceSchema } from '@/modules/catalog/schema';
import {
  blockedMinutes,
  isBookableAt,
  isResourceBookable,
  matchesSearch,
  serviceStats,
} from '@/modules/catalog/service';

describe('parseRupeesToPaisa (UT-011-01, BR-PY-07)', () => {
  it('converts whole rupees and up to two decimals exactly', () => {
    expect(parseRupeesToPaisa('2500')).toBe(250000);
    expect(parseRupeesToPaisa('2500.5')).toBe(250050);
    expect(parseRupeesToPaisa('2500.05')).toBe(250005);
    expect(parseRupeesToPaisa('0')).toBe(0);
    expect(parseRupeesToPaisa('0.01')).toBe(1);
    // A float-based parser gets this one wrong (1.15 * 100 = 114.99999999999999).
    expect(parseRupeesToPaisa('1.15')).toBe(115);
  });
  it('accepts thousands separators, spaces and an Rs/PKR prefix', () => {
    expect(parseRupeesToPaisa(' 12,500 ')).toBe(1250000);
    expect(parseRupeesToPaisa('Rs 1,234,567.89')).toBe(123456789);
    expect(parseRupeesToPaisa('PKR 700')).toBe(70000);
    expect(parseRupeesToPaisa('rs.700')).toBe(70000);
  });
  it('accepts South Asian lakh/crore grouping (review m8)', () => {
    expect(parseRupeesToPaisa('1,50,000')).toBe(15000000);
    expect(parseRupeesToPaisa('12,34,567.50')).toBe(123456750);
    expect(parseRupeesToPaisa('Rs 1,00,00,000')).toBe(MAX_PRICE_PAISA);
    for (const bad of ['1,5,000', '1,50,00', '123,45,678', ',50,000'])
      expect(parseRupeesToPaisa(bad), bad).toBeNull();
  });
  it('refuses more than two decimals, negatives, exponents and junk', () => {
    for (const bad of [
      '',
      ' ',
      '2500.123',
      '-1',
      '1e3',
      '12,34',
      '1,2345',
      'abc',
      '2500.',
      '.5',
      '١٢٣',
      '0x10',
    ])
      expect(parseRupeesToPaisa(bad), bad).toBeNull();
  });
  it('refuses absurdly long values instead of losing precision', () => {
    expect(parseRupeesToPaisa('999999999999999999')).toBeNull();
    expect(parseRupeesToPaisa('10000000')).toBe(MAX_PRICE_PAISA);
  });
  it('paisaToRupeesInput round-trips', () => {
    for (const p of [0, 1, 99, 100, 250050, 123456789, MAX_PRICE_PAISA])
      expect(parseRupeesToPaisa(paisaToRupeesInput(p))).toBe(p);
    expect(paisaToRupeesInput(250000)).toBe('2500');
    expect(paisaToRupeesInput(250005)).toBe('2500.05');
    expect(paisaToRupeesInput(null)).toBe('');
  });
});

const validService = {
  tenant: 'elmwood-dental',
  serviceId: null,
  version: null,
  name: '  Teeth   Whitening ',
  category: 'Cosmetic',
  description: '',
  durationMinutes: '60',
  bufferBeforeMinutes: '0',
  bufferAfterMinutes: '10',
  price: '14,000',
  deposit: '',
  onlineBookable: true,
  status: 'active',
  branchIds: ['11111111-0000-4000-8000-0000000000b1'],
  resourceTypes: ['Chair'],
};

describe('saveServiceSchema (UT-011-02)', () => {
  it('normalises names and converts money to paisa', () => {
    const r = saveServiceSchema.parse(validService);
    expect(r.name).toBe('Teeth Whitening');
    expect(r.price).toBe(1400000);
    expect(r.deposit).toBeNull();
    expect(r.durationMinutes).toBe(60);
  });
  it('enforces durations of 5–600 minutes in 5-minute steps', () => {
    for (const d of ['0', '3', '33', '605', 'abc'])
      expect(saveServiceSchema.safeParse({ ...validService, durationMinutes: d }).success, d).toBe(false);
    for (const d of ['5', '45', '600'])
      expect(saveServiceSchema.safeParse({ ...validService, durationMinutes: d }).success, d).toBe(true);
  });
  it('limits buffers to 0–120 minutes', () => {
    expect(saveServiceSchema.safeParse({ ...validService, bufferAfterMinutes: '125' }).success).toBe(false);
    expect(saveServiceSchema.safeParse({ ...validService, bufferBeforeMinutes: '-5' }).success).toBe(false);
  });
  it('refuses invalid prices and deposits above the price', () => {
    expect(saveServiceSchema.safeParse({ ...validService, price: '-1' }).success).toBe(false);
    expect(saveServiceSchema.safeParse({ ...validService, price: '10000000.01' }).success).toBe(false);
    expect(saveServiceSchema.safeParse({ ...validService, price: '12.345' }).success).toBe(false);
    const dep = saveServiceSchema.safeParse({ ...validService, price: '1000', deposit: '1500' });
    expect(dep.success).toBe(false);
    expect(dep.error?.issues[0]?.message).toMatch(/deposit/i);
    expect(saveServiceSchema.parse({ ...validService, deposit: '5,000' }).deposit).toBe(500000);
  });
  it('requires at least one valid branch and refuses control characters', () => {
    expect(saveServiceSchema.safeParse({ ...validService, branchIds: [] }).success).toBe(false);
    expect(saveServiceSchema.safeParse({ ...validService, branchIds: ['x'] }).success).toBe(false);
    expect(saveServiceSchema.safeParse({ ...validService, name: 'Bad\u0000name' }).success).toBe(false);
    expect(saveServiceSchema.safeParse({ ...validService, status: 'deleted' }).success).toBe(false);
  });
  it('refuses invisible and bidi characters but keeps line breaks in descriptions (review m1)', () => {
    for (const name of ['Sca\u200Bling', 'Evil \u202Egnilacs', 'Bell\u0007', 'Soft\u00ADhyphen'])
      expect(saveServiceSchema.safeParse({ ...validService, name }).success, JSON.stringify(name)).toBe(
        false,
      );
    expect(saveServiceSchema.safeParse({ ...validService, description: 'Line one\nLine two' }).success).toBe(
      true,
    );
    expect(saveServiceSchema.safeParse({ ...validService, description: 'Esc\u001b' }).success).toBe(false);
    expect(saveServiceSchema.safeParse({ ...validService, description: 'Hidden\u2066' }).success).toBe(false);
  });
});

describe('saveResourceSchema', () => {
  const valid = {
    tenant: 'elmwood-dental',
    resourceId: null,
    version: null,
    branchId: '11111111-0000-4000-8000-0000000000b1',
    name: 'Dental Chair D',
    resourceType: 'Chair',
    capacity: '1',
    status: 'maintenance',
    notes: '',
  };
  it('accepts a valid resource and checks capacity and status', () => {
    expect(saveResourceSchema.parse(valid).capacity).toBe(1);
    expect(saveResourceSchema.safeParse({ ...valid, capacity: '0' }).success).toBe(false);
    expect(saveResourceSchema.safeParse({ ...valid, capacity: '51' }).success).toBe(false);
    expect(saveResourceSchema.safeParse({ ...valid, status: 'suspended' }).success).toBe(false);
  });
});

describe('catalogue service logic', () => {
  it('blockedMinutes adds both buffers (BR-BK-04)', () => {
    expect(blockedMinutes({ durationMinutes: 45, bufferBeforeMinutes: 5, bufferAfterMinutes: 10 })).toBe(60);
  });
  it('bookability: active and offered at the branch; only active resources', () => {
    expect(isBookableAt({ status: 'active', branchIds: ['b1'] }, 'b1')).toBe(true);
    expect(isBookableAt({ status: 'active', branchIds: ['b1'] }, 'b2')).toBe(false);
    expect(isBookableAt({ status: 'archived', branchIds: ['b1'] }, 'b1')).toBe(false);
    expect(isResourceBookable({ status: 'active' })).toBe(true);
    expect(isResourceBookable({ status: 'maintenance' })).toBe(false);
    expect(isResourceBookable({ status: 'retired' })).toBe(false);
  });
  it('serviceStats counts active services, categories and the average price in paisa', () => {
    expect(
      serviceStats([
        { status: 'active', category: 'Treatments', pricePaisa: 700000 },
        { status: 'active', category: 'treatments', pricePaisa: 1100001 },
        { status: 'archived', category: 'Cosmetic', pricePaisa: 9900000 },
      ]),
    ).toEqual({ active: 2, categories: 1, averagePricePaisa: 900001 });
    expect(serviceStats([])).toEqual({ active: 0, categories: 0, averagePricePaisa: 0 });
  });
  it('matchesSearch is a case-insensitive substring match', () => {
    expect(matchesSearch('', 'x')).toBe(true);
    expect(matchesSearch('chair', 'Dental Chair A')).toBe(true);
    expect(matchesSearch('laser', 'Room', null)).toBe(false);
  });
});

describe('CSV export', () => {
  it('quotes cells and neutralises spreadsheet formulas', () => {
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(csvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(csvCell('-2+3')).toBe('"\'-2+3"');
    expect(csvCell(null)).toBe('""');
    expect(toCsv(['A', 'B'], [[1, 'x']])).toBe('"A","B"\r\n"1","x"');
  });
});

describe('catalogErrorMessage', () => {
  it('maps known keys and falls back for unknown ones', () => {
    expect(catalogErrorMessage('service_name_taken')).toMatch(/already exists/);
    expect(catalogErrorMessage('branch_forbidden')).toMatch(/branch you don’t manage/);
    expect(catalogErrorMessage('weird')).toBe('Couldn’t save the change. Please try again.');
  });
});
