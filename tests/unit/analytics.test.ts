import { describe, expect, it } from 'vitest';
import { reportFilters } from '@/modules/analytics/schema';
import { csvCell, coverage, groupLabel, type ReportRow } from '@/modules/analytics/service';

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

describe('groupLabel', () => {
  const row = (group_name: string, metric = 'completed', section = 'services') =>
    ({ section, group_name, metric, value: 1, unit: 'count' }) as ReportRow;
  it('hides the short ID when the name is unique', () => {
    const rows = [row('Cleaning [1a2b3c4d]'), row('Whitening [9f8e7d6c]')];
    expect(groupLabel(rows[0]!, rows)).toBe('Cleaning');
  });
  it('keeps the ID when two groups share a name', () => {
    const rows = [row('Cleaning [1a2b3c4d]'), row('Cleaning [9f8e7d6c]')];
    expect(groupLabel(rows[1]!, rows)).toBe('Cleaning [9f8e7d6c]');
  });
  it('shows status and method codes as words, other names unchanged', () => {
    expect(groupLabel(row('no_show'), [])).toBe('No show');
    expect(groupLabel(row('All selected'), [])).toBe('All selected');
    expect(groupLabel(row('2026-12-08'), [])).toBe('2026-12-08');
  });
});
