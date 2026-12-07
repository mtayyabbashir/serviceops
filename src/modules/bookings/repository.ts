import 'server-only';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { listServices } from '@/modules/catalog/repository';
import type { Workspace } from '@/modules/tenancy/context';
import { isModuleEnabled } from '@/modules/access/modules';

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
export async function loadBookingData(workspace: Workspace): Promise<BookingData> {
  const supabase = await createSupabaseServerClient();
  const tenantId = workspace.tenant.id;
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
            'id,starts_at,ends_at,status,version,price_paisa,source,customers(full_name),services(name),staff_profiles(display_name),branches(name)',
          )
          .eq('tenant_id', tenantId)
          .gte('starts_at', new Date(Date.now() - 86400000 * 14).toISOString())
          .order('starts_at', { ascending: false })
          .limit(250)
          .overrideTypes<AppointmentRecord[], { merge: false }>()
      : Promise.resolve({ data: [] as AppointmentRecord[], error: null }),
  ]);
  if (branchesRes.error || staffRes.error || appointmentRes.error)
    throw new Error('Unable to load booking workspace');
  const canRecordPayment =
    workspace.permissions.has('payment.record') || workspace.permissions.has('finance.view');
  const appointmentIds = (appointmentRes.data ?? []).map((a) => a.id);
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
    appointments: (appointmentRes.data ?? []).map((a) => ({
      id: a.id,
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
    checklistsEnabled: isModuleEnabled('checklists'),
    canCreateCustomer: workspace.permissions.has('customer.create'),
  };
}
