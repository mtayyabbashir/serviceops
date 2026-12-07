'use server';
import { revalidatePath } from 'next/cache';
import type { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getWorkspace } from '@/modules/tenancy/context';
import { bookingConflictMessage, staffErrorMessage } from './errors';
import {
  deleteExceptionSchema,
  leaveCancelSchema,
  leaveDecisionSchema,
  leaveRequestSchema,
  rosterExceptionSchema,
  staffProfileSchema,
  staffWeekSchema,
} from './schema';

export interface StaffActionResult {
  ok: boolean;
  error?: string;
}

const SESSION_EXPIRED = 'Your session has expired. Please sign in again.';

/**
 * Shared Server Action prologue: Zod validation, the session verified with the Auth server (writes),
 * and the business resolved from the caller's verified membership (never from client input). The
 * database functions are the authority for permissions, branch scope, rate limits and audit.
 */
async function prepare<S extends z.ZodType<{ tenant: string }>>(schema: S, input: unknown) {
  const parsed = schema.safeParse(input);
  if (!parsed.success)
    return { error: parsed.error.issues[0]?.message ?? 'Check the form and try again.' } as const;
  const supabase = await createSupabaseServerClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { error: SESSION_EXPIRED } as const;
  const workspace = await getWorkspace(parsed.data.tenant);
  if (!workspace) return { error: staffErrorMessage('forbidden') } as const;
  return { data: parsed.data as z.output<S>, supabase, workspace } as const;
}

function done(tenant: string, error: { message: string; details?: string | null } | null): StaffActionResult {
  if (error?.message === 'booking_conflict')
    return { ok: false, error: bookingConflictMessage(error.details) };
  if (error) return { ok: false, error: staffErrorMessage(error.message) };
  revalidatePath(`/app/${tenant}/roster`);
  return { ok: true };
}

export async function saveStaffProfile(input: unknown): Promise<StaffActionResult> {
  const ctx = await prepare(staffProfileSchema, input);
  if ('error' in ctx) return { ok: false, error: ctx.error };
  const v = ctx.data;
  if (v.staffId && !v.version) return { ok: false, error: staffErrorMessage('staff_version_conflict') };
  const { error } = await ctx.supabase.rpc('save_staff_profile', {
    p_tenant_id: ctx.workspace.tenant.id,
    p_staff_id: v.staffId as string,
    p_display_name: v.displayName,
    p_title: v.title,
    p_colour: v.colour,
    p_skills: v.skills,
    p_bookable: v.bookable,
    p_status: v.status,
    p_membership_id: v.membershipId as string,
    p_branch_ids: v.branchIds,
    p_expected_version: v.version as number,
  });
  return done(v.tenant, error);
}

export async function saveStaffWeek(input: unknown): Promise<StaffActionResult> {
  const ctx = await prepare(staffWeekSchema, input);
  if ('error' in ctx) return { ok: false, error: ctx.error };
  const v = ctx.data;
  const { error } = await ctx.supabase.rpc('save_staff_week', {
    p_staff_id: v.staffId,
    p_branch_id: v.branchId,
    p_days: v.days.map((d) => ({
      weekday: d.weekday,
      starts_at: d.startsAt,
      ends_at: d.endsAt,
      break_starts_at: d.breakStartsAt || null,
      break_ends_at: d.breakEndsAt || null,
    })),
  });
  return done(v.tenant, error);
}

export async function saveRosterException(input: unknown): Promise<StaffActionResult> {
  const ctx = await prepare(rosterExceptionSchema, input);
  if ('error' in ctx) return { ok: false, error: ctx.error };
  const v = ctx.data;
  if (v.exceptionId && !v.version)
    return { ok: false, error: staffErrorMessage('exception_version_conflict') };
  const shift = v.kind === 'shift';
  const { error } = await ctx.supabase.rpc('save_roster_exception', {
    p_staff_id: v.staffId,
    p_exception_id: v.exceptionId as string,
    p_on_date: v.onDate,
    p_kind: v.kind,
    p_branch_id: (shift ? v.branchId : null) as string,
    p_starts_at: (shift ? v.startsAt : null) as string,
    p_ends_at: (shift ? v.endsAt : null) as string,
    p_break_starts_at: (shift && v.breakStartsAt ? v.breakStartsAt : null) as string,
    p_break_ends_at: (shift && v.breakEndsAt ? v.breakEndsAt : null) as string,
    p_note: v.note,
    p_expected_version: v.version as number,
  });
  return done(v.tenant, error);
}

export async function deleteRosterException(input: unknown): Promise<StaffActionResult> {
  const ctx = await prepare(deleteExceptionSchema, input);
  if ('error' in ctx) return { ok: false, error: ctx.error };
  const { error } = await ctx.supabase.rpc('delete_roster_exception', {
    p_exception_id: ctx.data.exceptionId,
    p_expected_version: ctx.data.version,
  });
  return done(ctx.data.tenant, error);
}

export async function requestLeave(input: unknown): Promise<StaffActionResult> {
  const ctx = await prepare(leaveRequestSchema, input);
  if ('error' in ctx) return { ok: false, error: ctx.error };
  const v = ctx.data;
  const { error } = await ctx.supabase.rpc('request_leave', {
    p_staff_id: v.staffId,
    p_leave_type: v.leaveType,
    p_starts_on: v.startsOn,
    p_ends_on: v.endsOn,
    p_reason: v.reason,
  });
  return done(v.tenant, error);
}

export async function decideLeave(input: unknown): Promise<StaffActionResult> {
  const ctx = await prepare(leaveDecisionSchema, input);
  if ('error' in ctx) return { ok: false, error: ctx.error };
  const v = ctx.data;
  const { error } = await ctx.supabase.rpc('decide_leave', {
    p_leave_id: v.leaveId,
    p_decision: v.decision,
    p_note: v.note,
    p_expected_version: v.version,
  });
  return done(v.tenant, error);
}

export async function cancelLeave(input: unknown): Promise<StaffActionResult> {
  const ctx = await prepare(leaveCancelSchema, input);
  if ('error' in ctx) return { ok: false, error: ctx.error };
  const { error } = await ctx.supabase.rpc('cancel_leave', {
    p_leave_id: ctx.data.leaveId,
    p_expected_version: ctx.data.version,
  });
  return done(ctx.data.tenant, error);
}
