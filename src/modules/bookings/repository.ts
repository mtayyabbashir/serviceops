import 'server-only';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { listServices } from '@/modules/catalog/repository';
import type { Workspace } from '@/modules/tenancy/context';
import { isModuleEnabled } from '@/modules/access/modules';
import { addDays, localDateOf, zonedTimeToInstant } from '@/modules/staff/availability';
import { dayParam } from './schema';

/** Most rows one list shows; the date window keeps a busy day well under it. */
export const BOOKING_LIST_LIMIT = 500;

export interface BookingOption {
  id: string;
  name: string;
  branchIds?: string[];
  durationMinutes?: number;
  pricePaisa?: number;
}
export interface BookingStaff extends BookingOption {
  branchIds: string[];
}
export interface BookingBranch extends BookingOption {
  timeZone: string;
  status: string;
}
export interface BookingRow {
  id: string;
  branchId: string;
  staffId: string;
  startsAt: string;
  endsAt: string;
  status: string;
  version: number;
  pricePaisa: number;
  customer: string;
  service: string;
  staff: string;
  branch: string;
  source: string;
  paidPaisa: number;
  balancePaisa: number;
  invoiceStatus: string;
}
export interface BookingData {
  terminology?: { customer: string; provider: string; visit: string };
  branches: BookingBranch[];
  services: BookingOption[];
  staff: BookingStaff[];
  appointments: BookingRow[];
  canCreate: boolean;
  canView: boolean;
  canChangeStatus: boolean;
  canReschedule: boolean;
  canCancel: boolean;
  /** The listed window: `days` local days from `day` (YYYY-MM-DD) in `timeZone`. */
  day: string;
  days: number;
  today: string;
  /** Request time (ms) for time-dependent actions, so rendering stays pure. */
  now: number;
  timeZone: string;
  /** True when the window held more than BOOKING_LIST_LIMIT bookings (the rest are not shown). */
  truncated: boolean;
  /** Preparation checklists (industry module) are on for this deployment (D-15). */
  checklistsEnabled: boolean;
  canCreateCustomer: boolean;
  canRecordPayment: boolean;
}
interface StaffRecord {
  id: string;
  display_name: string;
  staff_branches: { branch_id: string }[];
}
interface AppointmentRecord {
  id: string;
  branch_id: string;
  staff_id: string;
  starts_at: string;
  ends_at: string;
  status: string;
  version: number;
  price_paisa: number;
  source: string;
  customers: { full_name: string } | null;
  services: { name: string } | null;
  staff_profiles: { display_name: string } | null;
  branches: { name: string } | null;
}
export async function loadBookingData(
  workspace: Workspace,
  window: { day?: string | undefined; days?: number } = {},
): Promise<BookingData> {
  const supabase = await createSupabaseServerClient();
  const tenantId = workspace.tenant.id;
  const zoneRes = await supabase
    .from('branches')
    .select('time_zone')
    .eq('tenant_id', tenantId)
    .eq('status', 'active')
    .order('name')
    .limit(1)
    .maybeSingle();
  if (zoneRes.error) throw new Error('Unable to load booking workspace');
  const timeZone = zoneRes.data?.time_zone ?? 'Asia/Karachi';
  const today = localDateOf(new Date(), timeZone);
  const day = window.day && dayParam.safeParse(window.day).success ? window.day : today;
  const days = Math.min(Math.max(window.days ?? 1, 1), 31);
  let from: Date, to: Date;
  try {
    from = zonedTimeToInstant(day, 0, timeZone);
    to = zonedTimeToInstant(addDays(day, days), 0, timeZone);
  } catch {
    from = zonedTimeToInstant(today, 0, timeZone);
    to = zonedTimeToInstant(addDays(today, days), 0, timeZone);
  }
  const canView =
    workspace.permissions.has('appointment.view') ||
    workspace.permissions.has('appointment.view_own') ||
    workspace.permissions.has('frontdesk.view');
  const canCreate = workspace.permissions.has('appointment.create');
  const [branchesRes, staffRes, services, appointmentRes] = await Promise.all([
    supabase
      .from('branches')
      .select('id,name,time_zone,status')
      .eq('tenant_id', tenantId)
      .eq('status', 'active')
      .order('name'),
    supabase
      .from('staff_profiles')
      .select('id,display_name,staff_branches(branch_id)')
      .eq('tenant_id', tenantId)
      .eq('status', 'active')
      .eq('bookable', true)
      .order('display_name')
      .overrideTypes<StaffRecord[], { merge: false }>(),
    listServices(supabase, tenantId, { activeOnly: true }),
    canView
      ? supabase
          .from('appointments')
          .select(
            'id,branch_id,staff_id,starts_at,ends_at,status,version,price_paisa,source,customers(full_name),services(name),staff_profiles(display_name),branches(name)',
          )
          .eq('tenant_id', tenantId)
          .gte('starts_at', from.toISOString())
          .lt('starts_at', to.toISOString())
          .order('starts_at', { ascending: true })
          .limit(BOOKING_LIST_LIMIT + 1)
          .overrideTypes<AppointmentRecord[], { merge: false }>()
      : Promise.resolve({ data: [] as AppointmentRecord[], error: null }),
  ]);
  if (branchesRes.error || staffRes.error || appointmentRes.error)
    throw new Error('Unable to load booking workspace');
  const canRecordPayment =
    workspace.permissions.has('payment.record') || workspace.permissions.has('finance.view');
  const listed = (appointmentRes.data ?? []).slice(0, BOOKING_LIST_LIMIT);
  const truncated = (appointmentRes.data ?? []).length > BOOKING_LIST_LIMIT;
  const appointmentIds = listed.map((a) => a.id);
  const invoicesRes =
    canRecordPayment && appointmentIds.length
      ? await supabase
          .from('invoices')
          .select('appointment_id,total_paisa,paid_paisa,status')
          .eq('tenant_id', tenantId)
          .in('appointment_id', appointmentIds)
      : { data: [], error: null };
  if (invoicesRes.error) throw new Error('Unable to load invoice balances');
  const invoiceByBooking = new Map((invoicesRes.data ?? []).map((i) => [i.appointment_id, i]));
  const industry = await supabase
    .from('industry_settings')
    .select('customer_label,provider_label,visit_label,enabled')
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (industry.error) throw new Error('Unable to load industry terminology');
  const labels = industry.data?.enabled ? industry.data : null;
  return {
    ...(labels
      ? {
          terminology: {
            customer: labels.customer_label,
            provider: labels.provider_label,
            visit: labels.visit_label,
          },
        }
      : {}),
    branches: (branchesRes.data ?? []).map((b) => ({
      id: b.id,
      name: b.name,
      timeZone: b.time_zone,
      status: b.status,
    })),
    services: services.map((s) => ({
      id: s.id,
      name: s.name,
      branchIds: s.branchIds,
      durationMinutes: s.durationMinutes,
      pricePaisa: s.pricePaisa,
    })),
    staff: (staffRes.data ?? []).map((s) => ({
      id: s.id,
      name: s.display_name,
      branchIds: s.staff_branches.map((b) => b.branch_id),
    })),
    appointments: listed.map((a) => ({
      id: a.id,
      branchId: a.branch_id,
      staffId: a.staff_id,
      startsAt: a.starts_at,
      endsAt: a.ends_at,
      status: a.status,
      version: a.version,
      pricePaisa: Number(a.price_paisa),
      customer: a.customers?.full_name ?? 'Customer',
      service: a.services?.name ?? 'Service',
      staff: a.staff_profiles?.display_name ?? 'Team member',
      branch: a.branches?.name ?? 'Branch',
      source: a.source,
      paidPaisa: Number(invoiceByBooking.get(a.id)?.paid_paisa ?? 0),
      balancePaisa:
        Number(invoiceByBooking.get(a.id)?.total_paisa ?? a.price_paisa) -
        Number(invoiceByBooking.get(a.id)?.paid_paisa ?? 0),
      invoiceStatus: invoiceByBooking.get(a.id)?.status ?? 'open',
    })),
    canCreate,
    canView,
    canRecordPayment: workspace.permissions.has('payment.record'),
    canChangeStatus: workspace.permissions.has('appointment.status.update'),
    canReschedule: workspace.permissions.has('appointment.update'),
    canCancel:
      workspace.permissions.has('appointment.cancel') &&
      workspace.permissions.has('appointment.status.update'),
    day,
    days,
    today,
    now: Date.now(),
    timeZone,
    truncated,
    checklistsEnabled: isModuleEnabled('checklists'),
    canCreateCustomer: workspace.permissions.has('customer.create'),
  };
}
