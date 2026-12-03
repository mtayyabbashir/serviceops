import { describe, expect, it } from 'vitest';
import { parseImportCsv } from '@/modules/data-management/csv';
import { importRows } from '@/modules/data-management/schema';

describe('customer import', () => {
  it('supports UTF-8 BOM, escaped quotes and CRLF', () => {
    expect(parseImportCsv('\uFEFFname,phone,email\r\n"Ali, ""Jr.""",03001234567,\r\n')).toEqual([
      { name: 'Ali, "Jr."', phone: '03001234567', email: '' },
    ]);
  });
  it('rejects malformed CSV and excess rows', () => {
    expect(() => parseImportCsv('name,phone,email\n"unfinished')).toThrow();
    expect(() =>
      parseImportCsv('name,phone,email\n' + Array.from({ length: 51 }, () => 'Ali,03001234567,').join('\n')),
    ).toThrow();
  });
  it('normalizes Pakistani phone numbers and refuses invalid addresses', () => {
    const v = importRows.parse([{ name: 'Ali Khan', phone: '03001234567', email: '' }]);
    expect(v[0]?.phone).toBe('+923001234567');
    expect(importRows.safeParse([{ name: 'Ali Khan', phone: 'invalid', email: '' }]).success).toBe(false);
  });
});
