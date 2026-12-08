import type { Database } from '@/lib/supabase/database.types';
import { humanize } from '@/lib/format';

export type ReportRow = Database['public']['Functions']['analytics_report']['Returns'][number];

export function csvCell(value: string | number): string {
  const raw = String(value);
  const safe = typeof value === 'string' && /^[\s]*[=+\-@\t\r\n]/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function reportCsv(rows: ReportRow[]): string {
  return [
    ['Section', 'Group', 'Metric', 'Value', 'Unit'].map(csvCell).join(','),
    ...rows.map((r) => [r.section, r.group_name, r.metric, r.value, r.unit].map(csvCell).join(',')),
  ].join('\r\n');
}

export function coverage(rows: ReportRow[], section: string): number {
  return Number(rows.find((r) => r.section === 'coverage' && r.group_name === section)?.value ?? 0);
}

export function reportValue(row: ReportRow): string {
  const value = Number(row.value);
  return row.unit === 'paisa'
    ? new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR' }).format(value / 100)
    : new Intl.NumberFormat('en-PK', { maximumFractionDigits: 2 }).format(value);
}

const ID_SUFFIX = / \[[0-9a-f]{8}\]$/;

/**
 * Readable group label. The report appends a short ID ("Cleaning [1a2b3c4d]") so two services, branches or
 * providers with the same name stay apart; the ID is shown only when another group in the same metric
 * has the same name. Status and method codes ("no_show", "bank_transfer") are shown as words.
 */
export function groupLabel(row: ReportRow, rows: ReportRow[]): string {
  const name = row.group_name.replace(ID_SUFFIX, '');
  if (name !== row.group_name) {
    const clash = rows.some(
      (r) =>
        r !== row &&
        r.section === row.section &&
        r.metric === row.metric &&
        r.group_name !== row.group_name &&
        r.group_name.replace(ID_SUFFIX, '') === name,
    );
    return clash ? row.group_name : name;
  }
  return /^[a-z]+(_[a-z]+)*$/.test(name) ? humanize(name) : name;
}
