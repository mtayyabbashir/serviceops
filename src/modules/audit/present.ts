/**
 * Presentation of audit events (FEAT-009): masking, readable metadata, actor names, CSV.
 * Pure functions; the server applies them BEFORE anything reaches the browser or a CSV file, so raw
 * IPs, email fingerprints and anything secret-looking never leave the server in full.
 */
import { actionLabel, categoryOf, OUTCOME_LABELS, type AuditOutcome } from './labels';

export const TIME_ZONE = 'Asia/Karachi';

/** A row as returned by public.audit_events_search / export_audit_events. */
export interface AuditEventRow {
  id: number;
  occurred_at: string;
  actor_user_id: string | null;
  actor_type: string;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  outcome: string;
  request_id: string | null;
  ip: unknown;
  metadata: unknown;
  actor_name?: string | null;
}

export interface DetailEntry {
  label: string;
  value: string;
}

/** What the browser receives for one event: already masked. */
export interface AuditEventView {
  id: number;
  time: string;
  timeFull: string;
  actor: string;
  action: string;
  actionLabel: string;
  category: string;
  outcome: AuditOutcome;
  outcomeLabel: string;
  resource: string;
  ip: string;
  requestId: string;
  details: DetailEntry[];
}

const SECRET_KEY =
  /(^|[_.-])(token|secret|password|passcode|otp|totp|api[_-]?key|key|authorization|cookie|session|nonce|code_verifier|refresh|jwt)($|[_.-])/i;
const FINGERPRINT_KEY = /(^|_)(hmac|hash|fingerprint|digest)($|_)/i;
const IP_KEY = /(^|_)ip($|_)|ip_address/i;
const JWT_LIKE = /^eyJ[\w-]+\.[\w-]+\.[\w-]*$/;
const LONG_OPAQUE = /^[A-Za-z0-9+/=_-]{32,}$/;
const MAX_VALUE = 200;
const MAX_ENTRIES = 60;

/** IPv4: last octet hidden (203.0.113.•). IPv6: first three groups only. */
export function maskIp(value: unknown): string {
  if (typeof value !== 'string' || !value) return '—';
  const ip = value.replace(/\/\d+$/, '');
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.•`;
  if (ip.includes(':')) {
    const groups = ip.split(':').filter(Boolean).slice(0, 3);
    return `${groups.join(':')}:•••`;
  }
  return '•••';
}

/** First 8 characters of a fingerprint (enough to correlate two rows, useless to reverse). */
export function abbreviate(value: string, keep = 8): string {
  return value.length <= keep ? value : `${value.slice(0, keep)}…`;
}

const KEY_LABELS: Record<string, string> = {
  email_hmac: 'Email fingerprint',
  reason: 'Reason',
  name: 'Name',
  description: 'Description',
  scope: 'Scope',
  view_mode: 'View mode',
  version: 'Version',
  previous_version: 'Previous version',
  permissions: 'Permissions',
  previous: 'Before',
  row_count: 'Rows',
  truncated: 'Truncated',
  filters: 'Filters',
  format: 'Format',
  role_id: 'Role',
  status: 'Status',
  note: 'Note',
  ip: 'IP address',
};

function keyLabel(key: string): string {
  const known = KEY_LABELS[key];
  if (known) return known;
  const words = key.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function clip(s: string): string {
  return s.length > MAX_VALUE ? `${s.slice(0, MAX_VALUE)}…` : s;
}

function scalar(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (SECRET_KEY.test(key)) return '[hidden]';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return String(value);
  const s = String(value);
  if (FINGERPRINT_KEY.test(key)) return abbreviate(s);
  if (IP_KEY.test(key)) return maskIp(s);
  if (JWT_LIKE.test(s)) return '[hidden]';
  if (LONG_OPAQUE.test(s)) return abbreviate(s);
  return clip(s.replace(/[\u0000-\u001f\u007f]/g, ' '));
}

/** Flattens metadata into readable "Before · Name: Front Desk" entries (nested objects, arrays). */
export function metadataEntries(metadata: unknown): DetailEntry[] {
  const out: DetailEntry[] = [];
  const walk = (value: unknown, path: string[], keys: string[]) => {
    if (out.length >= MAX_ENTRIES) return;
    const key = keys[keys.length - 1] ?? '';
    if (key && SECRET_KEY.test(key)) {
      out.push({ label: path.join(' · '), value: '[hidden]' });
      return;
    }
    if (Array.isArray(value)) {
      const items = value.map((v) =>
        v !== null && typeof v === 'object' ? JSON.stringify(v) : scalar(key, v),
      );
      out.push({ label: path.join(' · '), value: items.length ? clip(items.join(', ')) : '—' });
      return;
    }
    if (value !== null && typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>);
      if (!entries.length && path.length) out.push({ label: path.join(' · '), value: '—' });
      for (const [k, v] of entries) walk(v, [...path, keyLabel(k)], [...keys, k]);
      return;
    }
    out.push({ label: path.join(' · '), value: scalar(key, value) });
  };
  if (metadata !== null && typeof metadata === 'object' && !Array.isArray(metadata)) walk(metadata, [], []);
  return out;
}

/** Who did it: a member's name, "Platform" for platform staff, "System" for automated work. */
export function actorDisplay(
  row: Pick<AuditEventRow, 'actor_type' | 'actor_user_id' | 'action'>,
  names: ReadonlyMap<string, string>,
): string {
  if (row.actor_type === 'system' || (!row.actor_user_id && row.actor_type !== 'platform_admin'))
    return 'System';
  if (row.actor_type === 'platform_admin' || row.action.startsWith('platform.')) return 'Platform';
  return names.get(row.actor_user_id ?? '') ?? 'Former member';
}

const timeShort = new Intl.DateTimeFormat('en-PK', {
  timeZone: TIME_ZONE,
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
const timeFull = new Intl.DateTimeFormat('en-PK', {
  timeZone: TIME_ZONE,
  dateStyle: 'full',
  timeStyle: 'medium',
});

export function formatAuditTime(iso: string, full = false): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return (full ? timeFull : timeShort).format(d);
}

/** ISO-like local time for CSV (sortable, unambiguous): 2026-11-25 14:05:09 PKT. */
export function csvTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} PKT`;
}

function outcomeOf(value: string): AuditOutcome {
  return value === 'denied' || value === 'failure' ? value : 'success';
}

export function toView(row: AuditEventRow, names: ReadonlyMap<string, string>): AuditEventView {
  const outcome = outcomeOf(row.outcome);
  const resource = [row.resource_type, row.resource_id].filter(Boolean).join(' · ');
  return {
    id: row.id,
    time: formatAuditTime(row.occurred_at),
    timeFull: formatAuditTime(row.occurred_at, true),
    actor: actorDisplay(row, names),
    action: row.action,
    actionLabel: actionLabel(row.action),
    category: categoryOf(row.action)?.label ?? 'Other',
    outcome,
    outcomeLabel: OUTCOME_LABELS[outcome],
    resource: resource ? clip(resource) : '—',
    ip: maskIp(row.ip),
    requestId: row.request_id ? abbreviate(row.request_id, 12) : '—',
    details: metadataEntries(row.metadata),
  };
}

// CSV -------------------------------------------------------------------------------------------

/**
 * One CSV cell (RFC 4180 quoting) with spreadsheet formula-injection protection (OWASP): a value
 * starting with = + - @ (or a tab / carriage return) is prefixed with an apostrophe so spreadsheet
 * programs treat it as text.
 */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvLine(values: readonly unknown[]): string {
  return values.map(csvCell).join(',');
}

export const CSV_HEADER = [
  'Time (Asia/Karachi)',
  'Performed by',
  'Activity',
  'Action code',
  'Category',
  'Outcome',
  'Resource',
  'IP (masked)',
  'Details',
] as const;

export function toCsvRecord(row: AuditEventRow, names: ReadonlyMap<string, string>): string[] {
  const v = toView(row, names);
  return [
    csvTime(row.occurred_at),
    v.actor,
    v.actionLabel,
    v.action,
    v.category,
    v.outcomeLabel,
    v.resource === '—' ? '' : v.resource,
    v.ip === '—' ? '' : v.ip,
    v.details.map((d) => `${d.label}: ${d.value}`).join('; '),
  ];
}

/** Full CSV document (CRLF line endings, UTF-8 BOM so spreadsheet programs detect the encoding). */
export function toCsv(rows: readonly AuditEventRow[], names: ReadonlyMap<string, string>): string {
  return (
    '﻿' + [csvLine(CSV_HEADER), ...rows.map((r) => csvLine(toCsvRecord(r, names)))].join('\r\n') + '\r\n'
  );
}
