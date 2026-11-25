'use server';
import { revalidatePath } from 'next/cache';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { recordAccessDenied } from '@/modules/access/audit';
import { consumeAttempt } from '@/modules/identity/security-events';
import { getWorkspace } from '@/modules/tenancy/context';
import { customersToCsv, EXPORT_MAX_ROWS } from './csv';
import { customerErrorMessage, DENIAL_KEYS } from './errors';
import {
  anonymiseCustomer,
  createCustomer,
  createCustomerInline,
  CustomerRpcError,
  exportCustomerRows,
  getCustomerNotes,
  searchCustomersMinimal,
  setCustomerStatus,
  updateCustomer,
} from './repository';
import {
  anonymiseSchema,
  createCustomerSchema,
  exportSchema,
  inlineCustomerSchema,
  notesSchema,
  searchSchema,
  statusSchema,
  updateCustomerSchema,
} from './schema';
import type { CustomerHit, CustomerWriteOutcome } from './types';

/**
 * Customer Server Actions (FEAT-013). Each one validates input with Zod, verifies the session with the
 * Auth server (`getUser`), resolves the tenant from the caller's verified membership and calls the
 * database with the USER-SCOPED client. The database functions are the authority for permissions,
 * duplicates, rate limits and audit.
 */

export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

const SESSION_EXPIRED = 'Your session has expired. Please sign in again.';
const RELOAD = 'Something went wrong. Reload the page and try again.';

async function context(tenant: string) {
  const supabase = await createSupabaseServerClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { error: SESSION_EXPIRED } as const;
  const workspace = await getWorkspace(tenant);
  if (!workspace) return { error: customerErrorMessage('forbidden') } as const;
  return { supabase, userId: auth.user.id, workspace } as const;
}

function failure(e: unknown): { ok: false; error: string } {
  return { ok: false, error: customerErrorMessage(e instanceof CustomerRpcError ? e.key : null) };
}

const firstIssue = (issues: readonly { message: string }[]) => issues[0]?.message ?? 'Check the form.';

/** Minimal search for booking (id, name, masked phone). Exposed for FEAT-014 quick booking. */
export async function searchCustomers(input: unknown): Promise<ActionResult<CustomerHit[]>> {
  const parsed = searchSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error.issues) };
  const ctx = await context(parsed.data.tenant);
  if ('error' in ctx) return { ok: false, error: ctx.error as string };
  try {
    return {
      ok: true,
      data: await searchCustomersMinimal(ctx.supabase, ctx.workspace.tenant.id, parsed.data.query),
    };
  } catch (e) {
    // Review m4: refused searches are audited too (throttled, so refusals can't flood the log).
    if (e instanceof CustomerRpcError && e.key === 'forbidden') {
      const record = await consumeAttempt(`customer:search_denied:${ctx.userId}`, 20, 3600).catch(
        () => false,
      );
      if (record)
        await recordAccessDenied('access.customer_search.denied', ctx.userId, ctx.workspace.tenant.id, {
          reason: e.key,
        });
    }
    return failure(e);
  }
}

/** Internal notes for the profile and editor (customer.view via RLS); not sent with the list. */
export async function loadCustomerNotes(input: unknown): Promise<ActionResult<string | null>> {
  const parsed = notesSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: RELOAD };
  const ctx = await context(parsed.data.tenant);
  if ('error' in ctx) return { ok: false, error: ctx.error as string };
  try {
    return {
      ok: true,
      data: await getCustomerNotes(ctx.supabase, ctx.workspace.tenant.id, parsed.data.customerId),
    };
  } catch (e) {
    return failure(e);
  }
}

/** Inline creation while booking (prototype "Add new customer without leaving booking"). */
export async function createCustomerInlineAction(
  input: unknown,
): Promise<ActionResult<CustomerWriteOutcome>> {
  const parsed = inlineCustomerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error.issues) };
  const v = parsed.data;
  const ctx = await context(v.tenant);
  if ('error' in ctx) return { ok: false, error: ctx.error as string };
  try {
    const outcome = await createCustomerInline(
      ctx.supabase,
      ctx.workspace.tenant.id,
      { name: v.name, phoneE164: v.phone, email: v.email, marketingOptIn: v.marketingOptIn },
      v.confirmSharedPhone,
    );
    if (outcome.status === 'created') revalidatePath(`/app/${v.tenant}/customers`);
    return { ok: true, data: outcome };
  } catch (e) {
    return failure(e);
  }
}

export async function createCustomerAction(input: unknown): Promise<ActionResult<CustomerWriteOutcome>> {
  const parsed = createCustomerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error.issues) };
  const v = parsed.data;
  const ctx = await context(v.tenant);
  if ('error' in ctx) return { ok: false, error: ctx.error as string };
  try {
    const outcome = await createCustomer(
      ctx.supabase,
      ctx.workspace.tenant.id,
      {
        name: v.name,
        phoneE164: v.phone,
        email: v.email,
        segment: v.segment,
        tags: v.tags,
        notes: v.notes,
        marketingOptIn: v.marketingOptIn,
        preferredBranchId: v.preferredBranchId,
      },
      v.confirmSharedPhone,
    );
    if (outcome.status === 'created') revalidatePath(`/app/${v.tenant}/customers`);
    return { ok: true, data: outcome };
  } catch (e) {
    return failure(e);
  }
}

export async function updateCustomerAction(input: unknown): Promise<ActionResult<CustomerWriteOutcome>> {
  const parsed = updateCustomerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error.issues) };
  const v = parsed.data;
  const ctx = await context(v.tenant);
  if ('error' in ctx) return { ok: false, error: ctx.error as string };
  try {
    const outcome = await updateCustomer(
      ctx.supabase,
      v.customerId,
      v.version,
      {
        name: v.name,
        phoneE164: v.phone,
        email: v.email,
        segment: v.segment,
        tags: v.tags,
        notes: v.notes,
        marketingOptIn: v.marketingOptIn,
        preferredBranchId: v.preferredBranchId,
      },
      v.confirmSharedPhone,
    );
    if (outcome.status === 'updated') revalidatePath(`/app/${v.tenant}/customers`);
    return { ok: true, data: outcome };
  } catch (e) {
    return failure(e);
  }
}

export async function setCustomerStatusAction(input: unknown): Promise<ActionResult> {
  const parsed = statusSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: RELOAD };
  const v = parsed.data;
  const ctx = await context(v.tenant);
  if ('error' in ctx) return { ok: false, error: ctx.error as string };
  try {
    await setCustomerStatus(ctx.supabase, v.customerId, v.version, v.status);
    revalidatePath(`/app/${v.tenant}/customers`);
    return { ok: true, data: undefined };
  } catch (e) {
    return failure(e);
  }
}

/** Erasure (customer.delete, high privilege, aal2). Refusals are recorded as access denials. */
export async function anonymiseCustomerAction(input: unknown): Promise<ActionResult> {
  const parsed = anonymiseSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error.issues) };
  const v = parsed.data;
  const ctx = await context(v.tenant);
  if ('error' in ctx) return { ok: false, error: ctx.error as string };
  try {
    await anonymiseCustomer(ctx.supabase, v.customerId, v.version);
    revalidatePath(`/app/${v.tenant}/customers`);
    return { ok: true, data: undefined };
  } catch (e) {
    if (e instanceof CustomerRpcError && DENIAL_KEYS.has(e.key))
      await recordAccessDenied('access.customer_erase.denied', ctx.userId, ctx.workspace.tenant.id, {
        reason: e.key,
        customer_id: v.customerId,
      });
    return failure(e);
  }
}

export interface ExportResult {
  csv: string;
  filename: string;
  rows: number;
  truncated: boolean;
}

/** Server-side CSV (customer.export, high privilege): rate-limited and audited by the database. */
export async function exportCustomersCsv(input: unknown): Promise<ActionResult<ExportResult>> {
  const parsed = exportSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: RELOAD };
  const v = parsed.data;
  const ctx = await context(v.tenant);
  if ('error' in ctx) return { ok: false, error: ctx.error as string };
  try {
    const all = await exportCustomerRows(ctx.supabase, ctx.workspace.tenant.id, v.includeArchived);
    const rows = all.rows.slice(0, EXPORT_MAX_ROWS);
    const stamp = new Date().toISOString().slice(0, 10);
    return {
      ok: true,
      data: {
        csv: customersToCsv(rows),
        filename: `customers-${ctx.workspace.tenant.slug}-${stamp}.csv`,
        rows: rows.length,
        truncated: all.truncated || all.rows.length > EXPORT_MAX_ROWS,
      },
    };
  } catch (e) {
    if (e instanceof CustomerRpcError && e.key === 'forbidden')
      await recordAccessDenied('access.customer_export.denied', ctx.userId, ctx.workspace.tenant.id, {
        reason: e.key,
      });
    if (e instanceof CustomerRpcError && e.key === 'rate_limited')
      return {
        ok: false,
        error: 'You have exported customers several times this hour. Please try again later.',
      };
    return failure(e);
  }
}
