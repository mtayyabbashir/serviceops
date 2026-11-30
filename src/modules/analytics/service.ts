import type { Database } from '@/lib/supabase/database.types';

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
