import { describe, expect, it } from 'vitest';
import { reportFilters } from '@/modules/analytics/schema';
import { csvCell, coverage } from '@/modules/analytics/service';

describe('analytics reporting', () => {
  it('rejects invalid or excessive date ranges', () => {
    expect(reportFilters.safeParse({ from: '2026-12-01', to: '2026-11-01' }).success).toBe(false);
    expect(reportFilters.safeParse({ from: '2025-01-01', to: '2026-12-01' }).success).toBe(false);
    expect(reportFilters.safeParse({ from: '2026-11-01', to: '2026-12-01' }).success).toBe(true);
  });
  it('escapes spreadsheet formulas and quotes', () => {
    expect(csvCell('=1+1')).toBe('"\'=1+1"');
    expect(csvCell('A"B')).toBe('"A""B"');
    expect(csvCell(-100)).toBe('"-100"');
  });
  it('distinguishes missing coverage from a measured count', () => {
    expect(coverage([], 'finance')).toBe(0);
    expect(
      coverage(
        [{ section: 'coverage', group_name: 'finance', metric: 'branches', value: 2, unit: 'count' }],
        'finance',
      ),
    ).toBe(2);
  });
});
