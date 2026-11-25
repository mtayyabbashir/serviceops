/**
 * Customer CSV export (FEAT-013, D13-6). Pure functions; the server builds the file so nothing beyond
 * the export columns reaches the browser. Same cell rules as the FEAT-009 activity-log export (copied,
 * not imported, so the modules stay independent): RFC 4180 quoting and spreadsheet formula-injection
 * protection (OWASP: a value starting with = + - @, tab or carriage return gets a leading apostrophe).
 */
import { formatPkPhone } from './phone';
import { SEGMENT_LABEL, type CustomerSegment } from './types';

export const EXPORT_MAX_ROWS = 10_000;
const TIME_ZONE = 'Asia/Karachi';

export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  // Spreadsheets ignore leading Unicode spaces and accept full-width signs (＝ ＋ － ＠) as formulas.
  if (/^[\s\u00A0\u2000-\u200B\u3000\uFEFF]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20\t\r]/u.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvLine(values: readonly unknown[]): string {
  return values.map(csvCell).join(',');
}

/** 2026-11-25 14:05 PKT (sortable, unambiguous). */
export function csvTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute} PKT`;
}

/** A row as returned by `public.export_customers`. */
export interface CustomerExportRow {
  id: string;
  full_name: string;
  phone_e164: string | null;
  email: string | null;
  segment: string;
  tags: string[] | null;
  marketing_opt_in: boolean;
  marketing_opt_in_at: string | null;
  preferred_branch: string | null;
  status: string;
  created_at: string;
}

export const CSV_HEADER = [
  'Customer ID',
  'Name',
  'Phone',
  'Email',
  'Segment',
  'Tags',
  'Marketing opt-in',
  'Opt-in recorded (Asia/Karachi)',
  'Preferred branch',
  'Status',
  'Joined (Asia/Karachi)',
] as const;

export function customersToCsv(rows: readonly CustomerExportRow[]): string {
  const lines = [csvLine(CSV_HEADER)];
  for (const r of rows) {
    lines.push(
      csvLine([
        r.id,
        r.full_name,
        formatPkPhone(r.phone_e164),
        r.email ?? '',
        SEGMENT_LABEL[r.segment as CustomerSegment] ?? r.segment,
        (r.tags ?? []).join('; '),
        r.marketing_opt_in ? 'Yes' : 'No',
        csvTime(r.marketing_opt_in_at),
        r.preferred_branch ?? '',
        r.status,
        csvTime(r.created_at),
      ]),
    );
  }
  // BOM so spreadsheet programs read UTF-8 (Urdu names) correctly; CRLF per RFC 4180.
  return `﻿${lines.join('\r\n')}\r\n`;
}
