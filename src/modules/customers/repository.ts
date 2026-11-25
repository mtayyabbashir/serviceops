import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import type { CustomerExportRow } from './csv';
import { phoneQueryDigits } from './phone';
import {
  CUSTOMER_SEGMENTS,
  CUSTOMER_STATUSES,
  type CustomerHit,
  type CustomerListItem,
  type CustomerMatch,
  type CustomerSegment,
  type CustomerStatus,
  type CustomerWriteOutcome,
} from './types';

/**
 * Data access for customers (FEAT-013). Every function takes the USER-SCOPED client, so RLS and the
 * RPCs' permission checks apply. Exposed for FEAT-014 (booking): `searchCustomersMinimal` and
 * `createCustomerInline`.
 */
type Db = SupabaseClient<Database>;

export class CustomerRpcError extends Error {
  constructor(public readonly key: string) {
    super(key);
  }
}

const segmentOf = (v: string): CustomerSegment =>
  (CUSTOMER_SEGMENTS as readonly string[]).includes(v) ? (v as CustomerSegment) : 'standard';
const statusOf = (v: string): CustomerStatus =>
  (CUSTOMER_STATUSES as readonly string[]).includes(v) ? (v as CustomerStatus) : 'active';

function toMatches(value: unknown): CustomerMatch[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((m) => {
    if (!m || typeof m !== 'object') return [];
    const r = m as Record<string, unknown>;
    if (typeof r.id !== 'string' || typeof r.name !== 'string') return [];
    return [
      {
        id: r.id,
        name: r.name,
        phoneMasked: typeof r.phone_masked === 'string' ? r.phone_masked : '',
        ...(typeof r.status === 'string' ? { status: statusOf(r.status) } : {}),
      },
    ];
  });
}

/** Parses the jsonb outcome of create_customer / update_customer. */
export function parseWriteOutcome(value: unknown): CustomerWriteOutcome {
  const r = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  if (r.status === 'duplicate' || r.status === 'phone_in_use')
    return { status: r.status, matches: toMatches(r.matches) };
  if (r.status === 'created' || r.status === 'updated' || r.status === 'unchanged') {
    const c = (r.customer ?? {}) as Record<string, unknown>;
    return {
      status: r.status,
      customer: {
        id: String(c.id ?? ''),
        name: String(c.name ?? ''),
        ...(typeof c.phone_masked === 'string' ? { phoneMasked: c.phone_masked } : {}),
      },
    };
  }
  throw new CustomerRpcError('unexpected_response');
}

/** Minimal search: id, name and masked phone only (customer.search_minimal or customer.view). */
export async function searchCustomersMinimal(
  db: Db,
  tenantId: string,
  query: string,
): Promise<CustomerHit[]> {
  const { data, error } = await db.rpc('search_customers', { p_tenant_id: tenantId, p_query: query });
  if (error) throw new CustomerRpcError(error.message);
  return (data ?? []).map((r) => ({ id: r.id, name: r.full_name, phoneMasked: r.phone_masked }));
}

export interface CustomerFields {
  name: string;
  phoneE164: string;
  email: string | null;
  segment: CustomerSegment;
  tags: string[];
  notes: string | null;
  marketingOptIn: boolean;
  preferredBranchId: string | null;
}

export async function createCustomer(
  db: Db,
  tenantId: string,
  f: CustomerFields,
  confirmSharedPhone: boolean,
): Promise<CustomerWriteOutcome> {
  const { data, error } = await db.rpc('create_customer', {
    p_tenant_id: tenantId,
    p_full_name: f.name,
    p_phone: f.phoneE164,
    p_email: f.email as string,
    p_segment: f.segment,
    p_tags: f.tags,
    p_notes: f.notes as string,
    p_marketing_opt_in: f.marketingOptIn,
    p_preferred_branch_id: f.preferredBranchId as string,
    p_confirm_shared_phone: confirmSharedPhone,
  });
  if (error) throw new CustomerRpcError(error.message);
  return parseWriteOutcome(data);
}

/** Inline creation while booking: name, phone, email and consent only (works for "minimal" creators). */
export async function createCustomerInline(
  db: Db,
  tenantId: string,
  f: { name: string; phoneE164: string; email: string | null; marketingOptIn: boolean },
  confirmSharedPhone: boolean,
): Promise<CustomerWriteOutcome> {
  return createCustomer(
    db,
    tenantId,
    { ...f, segment: 'standard', tags: [], notes: null, preferredBranchId: null },
    confirmSharedPhone,
  );
}

export async function updateCustomer(
  db: Db,
  customerId: string,
  version: number,
  f: CustomerFields,
  confirmSharedPhone: boolean,
): Promise<CustomerWriteOutcome> {
  const { data, error } = await db.rpc('update_customer', {
    p_customer_id: customerId,
    p_expected_version: version,
    p_full_name: f.name,
    p_phone: f.phoneE164,
    p_email: f.email as string,
    p_segment: f.segment,
    p_tags: f.tags,
    p_notes: f.notes as string,
    p_marketing_opt_in: f.marketingOptIn,
    p_preferred_branch_id: f.preferredBranchId as string,
    p_confirm_shared_phone: confirmSharedPhone,
  });
  if (error) throw new CustomerRpcError(error.message);
  return parseWriteOutcome(data);
}

export async function setCustomerStatus(
  db: Db,
  customerId: string,
  version: number,
  status: 'active' | 'archived',
): Promise<void> {
  const { error } = await db.rpc('set_customer_status', {
    p_customer_id: customerId,
    p_status: status,
    p_expected_version: version,
  });
  if (error) throw new CustomerRpcError(error.message);
}

export async function anonymiseCustomer(db: Db, customerId: string, version: number): Promise<void> {
  const { error } = await db.rpc('anonymise_customer', {
    p_customer_id: customerId,
    p_expected_version: version,
  });
  if (error) throw new CustomerRpcError(error.message);
}

/** Export rows (one jsonb value: set-returning RPCs would be cut at PostgREST max_rows, review M1). */
export async function exportCustomerRows(
  db: Db,
  tenantId: string,
  includeArchived: boolean,
): Promise<{ rows: CustomerExportRow[]; truncated: boolean }> {
  const { data, error } = await db.rpc('export_customers', {
    p_tenant_id: tenantId,
    p_include_archived: includeArchived,
  });
  if (error) throw new CustomerRpcError(error.message);
  const value = (data ?? {}) as { rows?: unknown; truncated?: unknown };
  return {
    rows: Array.isArray(value.rows) ? (value.rows as CustomerExportRow[]) : [],
    truncated: value.truncated === true,
  };
}

// Directory (customer.view, RLS) ----------------------------------------------------------------------

export const PAGE_SIZE = 25;
const LIST_COLUMNS =
  'id, full_name, phone_e164, email, segment, tags, marketing_opt_in, marketing_opt_in_at, preferred_branch_id, status, created_at, version';

export interface DirectoryFilters {
  q: string;
  segment: CustomerSegment | 'all';
  status: CustomerStatus | 'all';
  page: number;
}

type ListRow = {
  id: string;
  full_name: string;
  phone_e164: string | null;
  email: string | null;
  segment: string;
  tags: string[] | null;
  marketing_opt_in: boolean;
  marketing_opt_in_at: string | null;
  preferred_branch_id: string | null;
  status: string;
  created_at: string;
  version: number;
};

function toListItem(r: ListRow): CustomerListItem {
  return {
    id: r.id,
    name: r.full_name,
    phone: r.phone_e164,
    email: r.email,
    segment: segmentOf(r.segment),
    tags: r.tags ?? [],
    marketingOptIn: r.marketing_opt_in,
    marketingOptInAt: r.marketing_opt_in_at,
    preferredBranchId: r.preferred_branch_id,
    status: statusOf(r.status),
    createdAt: r.created_at,
    version: r.version,
  };
}

/**
 * Directory search text → a PostgREST `or` filter. Only letters, digits, spaces and . @ ' - + survive,
 * so the value can't break out of the quoted filter syntax (no commas, quotes, parentheses, wildcards).
 */
export function directorySearchFilter(q: string): string | null {
  const clean = q
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N} .@'+-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  if (!clean) return null;
  const hasLetters = /\p{L}/u.test(clean);
  const digits = hasLetters ? '' : phoneQueryDigits(clean);
  const parts = [`full_name.ilike."*${clean}*"`, `email.ilike."*${clean}*"`];
  if (digits) parts.push(`phone_e164.like."*${digits}*"`);
  return parts.join(',');
}

export async function listCustomers(db: Db, tenantId: string, f: DirectoryFilters) {
  let query = db.from('customers').select(LIST_COLUMNS, { count: 'exact' }).eq('tenant_id', tenantId);
  if (f.segment !== 'all') query = query.eq('segment', f.segment);
  if (f.status !== 'all') query = query.eq('status', f.status);
  const search = directorySearchFilter(f.q);
  if (search) query = query.or(search);
  const from = (f.page - 1) * PAGE_SIZE;
  const { data, error, count } = await query
    .order('created_at', { ascending: false })
    .order('id')
    .range(from, from + PAGE_SIZE - 1);
  if (error) throw new Error('Could not load customers');
  return { rows: (data ?? []).map((r) => toListItem(r as ListRow)), total: count ?? 0 };
}

export async function getCustomer(db: Db, tenantId: string, id: string): Promise<CustomerListItem | null> {
  const { data, error } = await db
    .from('customers')
    .select(LIST_COLUMNS)
    .eq('tenant_id', tenantId)
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error('Could not load the customer');
  return data ? toListItem(data as ListRow) : null;
}

/** Internal notes of one customer, loaded only when its profile or editor opens (review nit). */
export async function getCustomerNotes(db: Db, tenantId: string, id: string): Promise<string | null> {
  const { data, error } = await db
    .from('customers')
    .select('notes')
    .eq('tenant_id', tenantId)
    .eq('id', id)
    .maybeSingle();
  if (error || !data) throw new CustomerRpcError('forbidden');
  return data.notes;
}

/** The prototype's four stat cards, counted by the database (no rows transferred). */
export async function customerStats(db: Db, tenantId: string) {
  const count = async (apply: (q: ReturnType<typeof base>) => ReturnType<typeof base>) => {
    const { count: n, error } = await apply(base());
    if (error) throw new Error('Could not load customer statistics');
    return n ?? 0;
  };
  const base = () =>
    db.from('customers').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId);
  const [records, vip, returning, optIns] = await Promise.all([
    count((q) => q.neq('status', 'anonymised')),
    count((q) => q.eq('status', 'active').eq('segment', 'vip')),
    count((q) => q.eq('status', 'active').eq('segment', 'returning')),
    count((q) => q.eq('status', 'active').eq('marketing_opt_in', true)),
  ]);
  return { records, vip, returning, optIns };
}
