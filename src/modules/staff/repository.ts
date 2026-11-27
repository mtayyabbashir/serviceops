import 'server-only';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import type { Workspace } from '@/modules/tenancy/context';
import { addDays, localDateOf } from './availability';

export interface BranchOption {
  id: string;
  name: string;
  opensAt: string;
  closesAt: string;
  active: boolean;
}

export interface WeeklyRow {
  branchId: string;
  weekday: number;
  startsAt: string;
  endsAt: string;
  breakStartsAt: string | null;
  breakEndsAt: string | null;
}

export interface StaffRow {
  id: string;
  displayName: string;
  title: string | null;
  colour: string;
  skills: string[];
  bookable: boolean;
  status: 'active' | 'inactive';
  version: number;
  membershipId: string | null;
  branchIds: string[];
  weekly: WeeklyRow[];
  isMe: boolean;
}

export interface ExceptionRow {
  id: string;
  staffId: string;
  onDate: string;
  kind: 'shift' | 'day_off';
  branchId: string | null;
  startsAt: string | null;
  endsAt: string | null;
  breakStartsAt: string | null;
  breakEndsAt: string | null;
  note: string | null;
  version: number;
}

export interface LeaveRow {
  id: string;
  staffId: string;
  leaveType: string;
  startsOn: string;
  endsOn: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  decisionNote: string | null;
  version: number;
}

export interface MemberOption {
  id: string;
  name: string;
}

export interface RosterData {
  today: string;
  branches: BranchOption[];
  staff: StaffRow[];
  exceptions: ExceptionRow[];
  leave: LeaveRow[];
  members: MemberOption[];
  /** True when a list was cut at the row limit (more rows exist). */
  truncated: { exceptions: boolean; leave: boolean };
  /** Branches where the viewer manages staff profiles (UI convenience; the database decides). */
  staffBranchScope: string[];
}

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : null);
const DEFAULT_TIME_ZONE = 'Asia/Karachi';
const ROW_LIMIT = 500;

/**
 * Loads the roster page under RLS with the user-scoped client: rows the viewer may not see are simply
 * absent. Exceptions from today on; leave that ended within the last 30 days or later.
 */
export async function loadRosterData(workspace: Workspace): Promise<RosterData> {
  const supabase = await createSupabaseServerClient();
  const tenantId = workspace.tenant.id;
  // "Today" in the business's own time zone, the same rule as private.tenant_today().
  const { data: tz } = await supabase.from('tenants').select('time_zone').eq('id', tenantId).maybeSingle();
  const today = localDateOf(new Date(), tz?.time_zone || DEFAULT_TIME_ZONE);
  const canLinkMembers = workspace.permissions.has('staff.manage');

  const [branchesRes, staffRes, hoursRes, exceptionsRes, leaveRes, meRes] = await Promise.all([
    supabase
      .from('branches')
      .select('id, name, opens_at, closes_at, status')
      .eq('tenant_id', tenantId)
      .order('name'),
    supabase
      .from('staff_profiles')
      .select(
        'id, display_name, title, colour, skills, bookable, status, version, membership_id, staff_branches(branch_id)',
      )
      .eq('tenant_id', tenantId)
      .order('display_name'),
    supabase
      .from('staff_working_hours')
      .select('staff_id, branch_id, weekday, starts_at, ends_at, break_starts_at, break_ends_at')
      .eq('tenant_id', tenantId)
      .order('weekday')
      .order('starts_at')
      .limit(5000),
    supabase
      .from('roster_exceptions')
      .select(
        'id, staff_id, on_date, kind, branch_id, starts_at, ends_at, break_starts_at, break_ends_at, note, version',
      )
      .eq('tenant_id', tenantId)
      .gte('on_date', today)
      .order('on_date')
      .limit(ROW_LIMIT),
    supabase
      .from('leave_requests')
      .select('id, staff_id, leave_type, starts_on, ends_on, reason, status, decision_note, version')
      .eq('tenant_id', tenantId)
      .gte('ends_on', addDays(today, -30))
      .order('starts_on')
      .limit(ROW_LIMIT),
    supabase
      .from('memberships')
      .select('id, membership_roles(branch_id, roles(scope, role_permissions(permission_code)))')
      .eq('tenant_id', tenantId)
      .eq('user_id', workspace.user.id)
      .maybeSingle(),
  ]);
  if (
    branchesRes.error ||
    staffRes.error ||
    hoursRes.error ||
    exceptionsRes.error ||
    leaveRes.error ||
    meRes.error
  )
    throw new Error('Could not load rosters');

  const myMembershipId = meRes.data?.id ?? null;
  const branches: BranchOption[] = branchesRes.data.map((b) => ({
    id: b.id,
    name: b.name,
    opensAt: hhmm(b.opens_at)!,
    closesAt: hhmm(b.closes_at)!,
    active: b.status === 'active',
  }));

  // Staff-manage branch scope from the viewer's own role assignments (display only).
  let staffBranchScope: string[] = [];
  for (const mr of meRes.data?.membership_roles ?? []) {
    const role = mr.roles as {
      scope: string;
      role_permissions: { permission_code: string }[];
    } | null;
    if (!role?.role_permissions.some((p) => p.permission_code === 'staff.manage')) continue;
    if (role.scope === 'organization') {
      staffBranchScope = branches.map((b) => b.id);
      break;
    }
    if (mr.branch_id) staffBranchScope.push(mr.branch_id);
  }

  let members: MemberOption[] = [];
  if (canLinkMembers) {
    const { data } = await supabase
      .from('memberships')
      .select('id, user_id, status')
      .eq('tenant_id', tenantId)
      .eq('status', 'active');
    const ids = (data ?? []).map((m) => m.user_id);
    const { data: profiles } = ids.length
      ? await supabase.from('profiles').select('id, first_name, last_name').in('id', ids)
      : { data: [] };
    const names = new Map(
      (profiles ?? []).map((p) => [p.id, [p.first_name, p.last_name].filter(Boolean).join(' ')]),
    );
    members = (data ?? [])
      .map((m) => ({ id: m.id, name: names.get(m.user_id) || 'Team member' }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  return {
    today,
    branches,
    staff: staffRes.data.map((s) => ({
      id: s.id,
      displayName: s.display_name,
      title: s.title,
      colour: s.colour,
      skills: s.skills,
      bookable: s.bookable,
      status: s.status as StaffRow['status'],
      version: s.version,
      membershipId: s.membership_id,
      isMe: myMembershipId !== null && s.membership_id === myMembershipId,
      branchIds: s.staff_branches.map((b) => b.branch_id),
      weekly: hoursRes.data
        .filter((h) => h.staff_id === s.id)
        .map((h) => ({
          branchId: h.branch_id,
          weekday: h.weekday,
          startsAt: hhmm(h.starts_at)!,
          endsAt: hhmm(h.ends_at)!,
          breakStartsAt: hhmm(h.break_starts_at),
          breakEndsAt: hhmm(h.break_ends_at),
        })),
    })),
    exceptions: exceptionsRes.data.map((e) => ({
      id: e.id,
      staffId: e.staff_id,
      onDate: e.on_date,
      kind: e.kind as ExceptionRow['kind'],
      branchId: e.branch_id,
      startsAt: hhmm(e.starts_at),
      endsAt: hhmm(e.ends_at),
      breakStartsAt: hhmm(e.break_starts_at),
      breakEndsAt: hhmm(e.break_ends_at),
      note: e.note,
      version: e.version,
    })),
    leave: leaveRes.data.map((l) => ({
      id: l.id,
      staffId: l.staff_id,
      leaveType: l.leave_type,
      startsOn: l.starts_on,
      endsOn: l.ends_on,
      reason: l.reason,
      status: l.status as LeaveRow['status'],
      decisionNote: l.decision_note,
      version: l.version,
    })),
    members,
    staffBranchScope,
    truncated: {
      exceptions: exceptionsRes.data.length >= ROW_LIMIT,
      leave: leaveRes.data.length >= ROW_LIMIT,
    },
  };
}
