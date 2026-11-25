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

const JWT_LIKE = /^eyJ[\w-]+\.[\w-]+\.[\w-]*$/;
const LONG_OPAQUE = /^[A-Za-z0-9+/=_-]{32,}$/;
const MAX_VALUE = 200;
const MAX_ENTRIES = 60;
const MAX_DEPTH = 6;

/** Words of a key, whatever its style: accessToken, access_token, ACCESS-TOKEN → ['access', 'token']. */
export function keyWords(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

// Substrings that mark a secret even when glued together (newpassword, clientsecret, apikey).
const SECRET_PARTS = [
  'token',
  'secret',
  'password',
  'passwd',
  'passcode',
  'apikey',
  'jwt',
  'cookie',
  'credential',
  'bearer',
  'authorization',
  'signature',
  'privatekey',
];
// Whole words only (too short to match inside other words safely).
const SECRET_WORDS = new Set([
  'key',
  'otp',
  'totp',
  'pin',
  'pwd',
  'session',
  'nonce',
  'verifier',
  'refresh',
  'auth',
  'sig',
]);

export function isSecretKey(key: string): boolean {
  const words = keyWords(key);
  const joined = words.join('');
  return words.some((w) => SECRET_WORDS.has(w)) || SECRET_PARTS.some((p) => joined.includes(p));
}

function isFingerprintKey(key: string): boolean {
  return keyWords(key).some((w) => ['hmac', 'hash', 'fingerprint', 'digest'].includes(w));
}

function isIpKey(key: string): boolean {
  const words = keyWords(key);
  return (
    words.some((w) => ['ip', 'ips', 'forwarded', 'addr'].includes(w)) || words.join('').includes('ipaddress')
  );
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const IPV4_IN_TEXT = /\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g;

/** Expands an IPv6 address to 8 groups (or null). An embedded IPv4 tail is returned separately. */
function parseIpv6(ip: string): { groups: string[]; v4: string | null } | null {
  if (!/^[0-9a-fA-F:.]+$/.test(ip) || !ip.includes(':')) return null;
  let v4: string | null = null;
  let head = ip;
  const last = ip.lastIndexOf(':');
  if (ip.slice(last + 1).includes('.')) {
    v4 = ip.slice(last + 1);
    if (!IPV4.test(v4)) return null;
    head = ip.slice(0, last + 1) + '0:0';
  }
  const halves = head.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || missing < 0) return null;
  const groups = [...left, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...right];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-fA-F]{1,4}$/.test(g))) return null;
  return { groups: groups.map((g) => g.toLowerCase().replace(/^0+(?=.)/, '')), v4 };
}

/**
 * IPv4: last octet hidden (203.0.113.•). IPv6: the /48 prefix only (first three groups of the
 * EXPANDED address). IPv4-mapped/compatible IPv6 is shown as the masked IPv4. Anything else: •••.
 */
export function maskIp(value: unknown): string {
  if (typeof value !== 'string' || !value) return '—';
  const ip = value.trim().replace(/\/\d+$/, '');
  const v4 = IPV4.exec(ip);
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.•`;
  const v6 = parseIpv6(ip);
  if (v6) {
    if (v6.v4) return maskIp(v6.v4);
    const g = v6.groups;
    if (g.slice(0, 5).every((x) => x === '0') && g[5] === 'ffff')
      return `${parseInt(g[6]!, 16) >> 8}.${parseInt(g[6]!, 16) & 255}.${parseInt(g[7]!, 16) >> 8}.•`;
    return `${g.slice(0, 3).join(':')}:•••`;
  }
  return '•••';
}

function looksLikeIp(token: string): boolean {
  const t = token.replace(/\/\d+$/, '');
  return IPV4.test(t) || parseIpv6(t) !== null;
}

/** Masks every IP address found in free text (IPv4 anywhere; IPv6 as separate tokens). */
export function maskIpsInText(text: string): string {
  return text
    .replace(IPV4_IN_TEXT, (_m, a, b, c) => `${a}.${b}.${c}.•`)
    .split(/([\s,;]+)/)
    .map((tok) =>
      tok.includes(':') && looksLikeIp(tok.replace(/^\[|\]$/g, ''))
        ? maskIp(tok.replace(/^\[|\]$/g, ''))
        : tok,
    )
    .join('');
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
  const words = keyWords(key)
    .map((w) => (w === 'ip' || w === 'id' ? w.toUpperCase() : w))
    .join(' ');
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

function clip(s: string): string {
  return s.length > MAX_VALUE ? `${s.slice(0, MAX_VALUE)}…` : s;
}

function scalar(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (key && isSecretKey(key)) return '[hidden]';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return String(value);
  const s = String(value).replace(/[\u0000-\u001f\u007f]/g, ' ');
  if (key && isFingerprintKey(key)) return abbreviate(s);
  if (key && isIpKey(key))
    return clip(
      s
        .split(/\s*,\s*/)
        .map(maskIp)
        .join(', '),
    );
  if (JWT_LIKE.test(s)) return '[hidden]';
  if (LONG_OPAQUE.test(s)) return abbreviate(s);
  return clip(maskIpsInText(s));
}

/**
 * Flattens metadata into readable "Before · Name: Front Desk" entries. Objects and arrays are walked
 * recursively (objects inside arrays get "#n" labels), so masking applies at every depth.
 */
export function metadataEntries(metadata: unknown): DetailEntry[] {
  const out: DetailEntry[] = [];
  const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object';
  const walk = (value: unknown, path: string[], key: string, depth: number) => {
    if (out.length >= MAX_ENTRIES) return;
    const label = path.join(' · ');
    if (key && isSecretKey(key)) {
      out.push({ label, value: '[hidden]' });
      return;
    }
    if (depth > MAX_DEPTH && isObject(value)) {
      out.push({ label, value: '[nested]' });
      return;
    }
    if (Array.isArray(value)) {
      if (!value.length) out.push({ label, value: '—' });
      else if (value.every((v) => !isObject(v)))
        out.push({ label, value: clip(value.map((v) => scalar(key, v)).join(', ')) });
      else value.forEach((v, i) => walk(v, [...path, `#${i + 1}`], key, depth + 1));
      return;
    }
    if (isObject(value)) {
      const entries = Object.entries(value);
      if (!entries.length && path.length) out.push({ label, value: '—' });
      for (const [k, v] of entries) walk(v, [...path, keyLabel(k)], k, depth + 1);
      return;
    }
    out.push({ label, value: scalar(key, value) });
  };
  if (isObject(metadata) && !Array.isArray(metadata)) walk(metadata, [], '', 0);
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
    ip: maskIp(typeof row.ip === 'string' ? row.ip : null),
    requestId: row.request_id ? abbreviate(row.request_id, 12) : '—',
    details: metadataEntries(row.metadata),
  };
}

// CSV -------------------------------------------------------------------------------------------

/**
 * One CSV cell (RFC 4180 quoting) with spreadsheet formula-injection protection (OWASP): a value
 * starting with = + - @ (also fullwidth, or after leading whitespace/newlines), tab or CR is prefixed
 * with an apostrophe so spreadsheet programs treat it as text.
 */
// Leading whitespace (incl. no-break / ideographic spaces) then = + - @ (or fullwidth forms), tab or CR.
const FORMULA_START = /^[\s\u00a0\u3000\ufeff]*[=+\-@\uff1d\uff0b\uff0d\uff20\t\r]/;

export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (FORMULA_START.test(s)) s = `'${s}`;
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
