'use server';
import { revalidatePath } from 'next/cache';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/modules/tenancy/context';
import {
  availabilityInput,
  bookingInput,
  rescheduleInput,
  statusInput,
  type AvailabilitySlot,
} from './schema';

export type BookingResult = { ok: true; id?: string } | { ok: false; error: string };
const ERRORS: Record<string, string> = {
  forbidden: 'You do not have permission for this branch.',
  unavailable: 'That staff member, branch or service is not available.',
  invalid_assignment: 'The selected customer, staff or service is not available at this branch.',
  staff_conflict: 'The selected team member already has an overlapping booking.',
  resource_conflict: 'All required rooms or equipment are booked for this time.',
  daily_capacity_reached: 'The doctor has reached the configured daily patient limit.',
  outside_staff_roster: 'The provider is not rostered to work at this time, or is on leave.',
  outside_branch_hours: 'This booking is outside branch opening hours.',
  invalid_start: 'Choose a valid future appointment date and time.',
  version_conflict: 'The booking changed while you were viewing it. Refresh and try again.',
  invalid_transition: 'This appointment cannot move to that status.',
  industry_minimum_notice: 'This service requires a longer booking notice period.',
  industry_online_disabled: 'This service must be booked by staff.',
  industry_checklist_incomplete: 'Complete the appointment preparation checklist before starting service.',
  industry_rebooking_required: 'Cancel and rebook to reset the preparation checklist.',
  rate_limited: 'Too many attempts. Try again later.',
  invalid_input: 'Check the booking details and try again.',
  check_in_not_today: 'Only today’s appointments can be checked in.',
  no_show_too_early: 'An appointment can be marked as a no-show only after its start time.',
  restore_not_today: 'A no-show can be restored only on the day of the appointment.',
  restore_package_booking:
    'This visit used a package session that was already returned. Book a new appointment instead.',
  package_reserved_appointment_cannot_change:
    'This appointment uses a package session, so it can’t be moved. Cancel it and book again.',
};
function errorFor(message: string) {
  return ERRORS[message] ?? 'The operation could not be completed. Please refresh and try again.';
}
async function context(tenant: string, permission: string) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Please sign in again.' } as const;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/quick-book`);
  if (!workspace || !workspace.permissions.has(permission as 'appointment.create'))
    return { error: 'You do not have access.' } as const;
  return { supabase, workspace } as const;
}
export async function bookAppointment(input: unknown): Promise<BookingResult> {
  const result = bookingInput.safeParse(input);
  if (!result.success)
    return { ok: false, error: result.error.issues[0]?.message ?? 'Check booking information.' };
  const v = result.data;
  const ctx = await context(v.tenant, 'appointment.create');
  if ('error' in ctx) return { ok: false, error: ctx.error ?? 'Not authorized.' };
  const { data, error } = await ctx.supabase.rpc('create_appointment', {
    p_tenant_id: ctx.workspace.tenant.id,
    p_branch_id: v.branchId,
    p_customer_id: v.customerId,
    p_service_id: v.serviceId,
    p_staff_id: v.staffId,
    p_starts_at: v.startsAt,
    p_source: v.source,
    p_notes: v.notes,
  });
  if (error) return { ok: false, error: errorFor(error.message) };
  revalidatePath(`/app/${v.tenant}/appointments`);
  revalidatePath(`/app/${v.tenant}/frontdesk`);
  return { ok: true, id: data };
}
export async function updateAppointmentStatus(input: unknown): Promise<BookingResult> {
  const parsed = statusInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Invalid appointment action.' };
  const v = parsed.data;
  const ctx = await context(
    v.tenant,
    v.status === 'cancelled' ? 'appointment.cancel' : 'appointment.status.update',
  );
  if ('error' in ctx) return { ok: false, error: ctx.error ?? 'Not authorized.' };
  const { error } = await ctx.supabase.rpc('change_appointment_status', {
    p_id: v.id,
    p_status: v.status,
    p_version: v.version,
  });
  if (error) return { ok: false, error: errorFor(error.message) };
  revalidatePath(`/app/${v.tenant}/appointments`);
  revalidatePath(`/app/${v.tenant}/frontdesk`);
  return { ok: true };
}
export async function rescheduleAppointment(input: unknown): Promise<BookingResult> {
  const parsed = rescheduleInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Choose a provider and a valid date and time.' };
  const v = parsed.data;
  const ctx = await context(v.tenant, 'appointment.update');
  if ('error' in ctx) return { ok: false, error: ctx.error ?? 'Not authorized.' };
  const { error } = await ctx.supabase.rpc('reschedule_appointment', {
    p_id: v.id,
    p_version: v.version,
    p_starts_at: v.startsAt,
    p_staff_id: v.staffId,
  });
  if (error) {
    if (!ERRORS[error.message]) console.error('reschedule_appointment failed', { code: error.code });
    return { ok: false, error: errorFor(error.message) };
  }
  revalidatePath(`/app/${v.tenant}/appointments`);
  revalidatePath(`/app/${v.tenant}/frontdesk`);
  revalidatePath(`/app/${v.tenant}/calendar`);
  return { ok: true, id: v.id };
}

export type AvailabilityResult = { ok: true; slots: AvailabilitySlot[] } | { ok: false; error: string };
/** Free start times for the booking form (advisory: create_appointment re-checks on save). */
export async function loadAvailability(input: unknown): Promise<AvailabilityResult> {
  const parsed = availabilityInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Choose a branch, service and day.' };
  const v = parsed.data;
  const ctx = await context(v.tenant, 'appointment.create');
  if ('error' in ctx) return { ok: false, error: ctx.error ?? 'Not authorized.' };
  const { data, error } = await ctx.supabase.rpc('booking_availability', {
    p_tenant_id: ctx.workspace.tenant.id,
    p_branch_id: v.branchId,
    p_service_id: v.serviceId,
    p_day: v.day,
    ...(v.staffId ? { p_staff_id: v.staffId } : {}),
  });
  if (error) {
    if (!ERRORS[error.message]) console.error('booking_availability failed', { code: error.code });
    return {
      ok: false,
      error: error.message === 'invalid_start' ? 'Choose today or a later day.' : errorFor(error.message),
    };
  }
  return {
    ok: true,
    slots: (data ?? []).flatMap((r) =>
      (r.starts_at ?? []).map((startsAt) => ({ staffId: r.staff_id, startsAt })),
    ),
  };
}
