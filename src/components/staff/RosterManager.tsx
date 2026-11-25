'use client';
import { useMemo, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Field } from '@/components/ui/Field';
import { Icon } from '@/components/ui/Icon';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { Badge, Button, Card, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { initials } from '@/lib/format';
import {
  cancelLeave,
  decideLeave,
  deleteRosterException,
  requestLeave,
  saveRosterException,
  saveStaffProfile,
  saveStaffWeek,
  type StaffActionResult,
} from '@/modules/staff/actions';
import { addDays } from '@/modules/staff/availability';
import type { ExceptionRow, LeaveRow, RosterData, StaffRow } from '@/modules/staff/repository';
import { LEAVE_TYPES, LEAVE_TYPE_LABEL, STAFF_COLOURS, WEEKDAYS } from '@/modules/staff/schema';

export interface RosterAbilities {
  viewStaff: boolean;
  manageStaff: boolean;
  manageRoster: boolean;
  approveLeave: boolean;
  requestLeave: boolean;
}

const COLOUR_NAMES: Record<string, string> = {
  '#12877f': 'Teal',
  '#4a83bd': 'Blue',
  '#8b72b9': 'Purple',
  '#dc8b3c': 'Amber',
  '#cf5656': 'Red',
  '#198663': 'Green',
};

/** Prototype `monthFmt()`: "Dec 1". Dates are local calendar dates (Asia/Karachi), formatted in UTC. */
function monthFmt(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function range(a: string | null, b: string | null) {
  return a && b ? `${a}–${b}` : '—';
}

interface WeekDraft {
  staff: StaffRow;
  branchId: string;
  days: {
    weekday: number;
    on: boolean;
    startsAt: string;
    endsAt: string;
    breakStartsAt: string;
    breakEndsAt: string;
  }[];
  split: boolean;
}

interface ExceptionDraft {
  exceptionId: string | null;
  version: number | null;
  staffId: string;
  onDate: string;
  kind: 'shift' | 'day_off';
  branchId: string;
  startsAt: string;
  endsAt: string;
  breakStartsAt: string;
  breakEndsAt: string;
  note: string;
}

interface LeaveDraft {
  staffId: string;
  leaveType: (typeof LEAVE_TYPES)[number];
  startsOn: string;
  endsOn: string;
  reason: string;
}

interface ProfileDraft {
  staffId: string | null;
  version: number | null;
  displayName: string;
  title: string;
  colour: string;
  skills: string;
  bookable: boolean;
  status: 'active' | 'inactive';
  membershipId: string;
  branchIds: Set<string>;
}

/**
 * Prototype `rosterPage()` ("Rosters & leave" / "My roster & leave"), `openRosterShift()`, the leave
 * editor and the staff editor, backed by the FEAT-012 database functions. Buttons are shown from
 * permissions for convenience only; the database enforces permissions and branch scope.
 */
export function RosterManager({
  tenant,
  data,
  can,
}: {
  tenant: string;
  data: RosterData;
  can: RosterAbilities;
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [week, setWeek] = useState<WeekDraft | null>(null);
  const [exception, setException] = useState<ExceptionDraft | null>(null);
  const [leave, setLeave] = useState<LeaveDraft | null>(null);
  const [rejecting, setRejecting] = useState<{
    row: LeaveRow;
    note: string;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [profile, setProfile] = useState<ProfileDraft | null>(null);

  const staffById = useMemo(() => new Map(data.staff.map((s) => [s.id, s])), [data.staff]);
  const branchById = useMemo(() => new Map(data.branches.map((b) => [b.id, b])), [data.branches]);
  const me = data.staff.filter((s) => s.isMe && s.status === 'active');
  const managerView = can.manageRoster || can.approveLeave || can.viewStaff || can.manageStaff;
  const activeStaff = data.staff.filter((s) => s.status === 'active');
  const leaveCandidates = can.approveLeave ? activeStaff : me;
  const name = (id: string) => staffById.get(id)?.displayName ?? '—';
  const branchName = (id: string | null) => (id ? (branchById.get(id)?.name ?? '—') : '—');

  function run(action: () => Promise<StaffActionResult>, success: string, close: () => void) {
    setError(null);
    startTransition(async () => {
      const result = await action();
      if (!result.ok) {
        setError(result.error ?? 'Couldn’t save the change.');
        return;
      }
      close();
      toast(success);
      router.refresh();
    });
  }

  function runInline(action: () => Promise<StaffActionResult>, success: string) {
    startTransition(async () => {
      const result = await action();
      if (!result.ok) {
        toast(result.error ?? 'Couldn’t save the change.', true);
        return;
      }
      toast(success);
      router.refresh();
    });
  }

  // Openers ---------------------------------------------------------------------------------------
  function openWeek(staff: StaffRow, branchId: string) {
    const rows = staff.weekly.filter((w) => w.branchId === branchId);
    const branch = branchById.get(branchId);
    setError(null);
    setWeek({
      staff,
      branchId,
      split: WEEKDAYS.some(([d]) => rows.filter((r) => r.weekday === d).length > 1),
      days: WEEKDAYS.map(([weekday]) => {
        const row = rows.find((r) => r.weekday === weekday);
        return {
          weekday,
          on: Boolean(row),
          startsAt: row?.startsAt ?? branch?.opensAt ?? '09:00',
          endsAt: row?.endsAt ?? branch?.closesAt ?? '18:00',
          breakStartsAt: row?.breakStartsAt ?? '',
          breakEndsAt: row?.breakEndsAt ?? '',
        };
      }),
    });
  }

  function openException(row: ExceptionRow | null) {
    const staff = row ? staffById.get(row.staffId) : activeStaff[0];
    if (!staff) return;
    setError(null);
    setException({
      exceptionId: row?.id ?? null,
      version: row?.version ?? null,
      staffId: staff.id,
      onDate: row?.onDate ?? addDays(data.today, 1),
      kind: row?.kind ?? 'shift',
      branchId: row?.branchId ?? staff.branchIds[0] ?? '',
      startsAt: row?.startsAt ?? '09:00',
      endsAt: row?.endsAt ?? '18:00',
      breakStartsAt: row?.breakStartsAt ?? '',
      breakEndsAt: row?.breakEndsAt ?? '',
      note: row?.note ?? '',
    });
  }

  function openLeave() {
    const staff = me[0] ?? leaveCandidates[0];
    if (!staff) return;
    setError(null);
    setLeave({
      staffId: staff.id,
      leaveType: 'annual',
      startsOn: data.today,
      endsOn: data.today,
      reason: '',
    });
  }

  function openProfile(staff: StaffRow | null) {
    setError(null);
    setProfile({
      staffId: staff?.id ?? null,
      version: staff?.version ?? null,
      displayName: staff?.displayName ?? '',
      title: staff?.title ?? '',
      colour: staff?.colour ?? STAFF_COLOURS[0],
      skills: staff?.skills.join(', ') ?? '',
      bookable: staff?.bookable ?? true,
      status: staff?.status ?? 'active',
      membershipId: staff?.membershipId ?? '',
      branchIds: new Set(staff?.branchIds ?? data.staffBranchScope.slice(0, 1)),
    });
  }

  // Derived rows ------------------------------------------------------------------------------------
  const weeklyRows = data.staff
    .filter((s) => s.status === 'active')
    .flatMap((s) => s.branchIds.map((branchId) => ({ staff: s, branchId })));
  const upcomingApproved = data.leave.filter((l) => l.status === 'approved' && l.endsOn >= data.today);
  const pendingCount = data.leave.filter((l) => l.status === 'pending').length;

  const actions: ReactNode = (
    <>
      {can.manageRoster && activeStaff.length ? (
        <Button icon="plus" onClick={() => openException(null)}>
          Publish shift
        </Button>
      ) : null}
      {can.requestLeave && leaveCandidates.length ? (
        <Button icon="plus" variant="soft" onClick={openLeave}>
          Request leave
        </Button>
      ) : null}
    </>
  );

  return (
    <>
      <PageHead
        title={managerView ? 'Roster & shift management' : 'My roster & leave'}
        subtitle="Publish date-specific shifts, breaks and controlled exceptions. Booking availability checks these rules."
        actions={actions}
      />
      <div className="grid three">
        <Stat
          label="Service providers"
          value={activeStaff.filter((s) => s.bookable).length}
          icon="users"
          detail="Bookable staff"
        />
        <Stat
          label="Published shift overrides"
          value={data.exceptions.length}
          icon="calendar"
          detail="Date-specific rosters"
          theme="blue"
        />
        <Stat
          label="Approved absences"
          value={upcomingApproved.length}
          icon="clock"
          detail={pendingCount ? `Blocked for booking · ${pendingCount} pending` : 'Blocked for booking'}
          theme="gold"
        />
      </div>
      <div className="section-gap" />

      {/* Keeps the heading outline h1 → h2 → h3 (cards use h3, as in the prototype). */}
      <h2 className="sr-only">Schedules and leave</h2>
      <Card title="Regular weekly shifts" subtitle="Default hours when no daily override is published">
        <DataTable
          caption="Regular weekly shifts"
          columns={['Employee', 'Branch', ...WEEKDAYS.map(([, , short]) => short), 'Action']}
          rowCount={weeklyRows.length}
          emptyTitle={data.staff.length ? 'No active staff' : 'No staff profiles yet'}
        >
          {weeklyRows.map(({ staff, branchId }) => (
            <tr key={`${staff.id}:${branchId}`}>
              <td className="primary-col">{staff.displayName}</td>
              <td>{branchName(branchId)}</td>
              {WEEKDAYS.map(([day, dayName]) => {
                const shifts = staff.weekly.filter((w) => w.branchId === branchId && w.weekday === day);
                return (
                  <td
                    key={day}
                    aria-label={`${dayName}: ${shifts.length ? shifts.map((s) => range(s.startsAt, s.endsAt)).join(', ') : 'Off'}`}
                  >
                    {shifts.length ? (
                      shifts.map((s) => (
                        <div key={s.startsAt}>
                          {range(s.startsAt, s.endsAt)}
                          {s.breakStartsAt ? (
                            <div className="tiny muted">Break {range(s.breakStartsAt, s.breakEndsAt)}</div>
                          ) : null}
                        </div>
                      ))
                    ) : (
                      <span className="muted">Off</span>
                    )}
                  </td>
                );
              })}
              <td>
                {can.manageRoster ? (
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => openWeek(staff, branchId)}
                    aria-label={`Edit regular shift for ${staff.displayName} at ${branchName(branchId)}`}
                  >
                    Edit regular shift
                  </button>
                ) : (
                  'View only'
                )}
              </td>
            </tr>
          ))}
        </DataTable>
      </Card>
      <div className="section-gap" />

      <div className="grid two">
        <Card
          title="Date-specific roster"
          subtitle="Overrides regular weekly working hours on selected dates"
        >
          <DataTable
            caption="Date-specific roster"
            columns={['Employee', 'Date', 'Shift', 'Break', 'Branch', 'Action']}
            rowCount={data.exceptions.length}
            emptyTitle="No shifts published yet"
          >
            {data.exceptions.map((e) => (
              <tr key={e.id}>
                <td className="primary-col">
                  {name(e.staffId)}
                  {e.note ? <div className="tiny muted">{e.note}</div> : null}
                </td>
                <td>{monthFmt(e.onDate)}</td>
                <td>
                  {e.kind === 'day_off' ? <span className="pill">Day off</span> : range(e.startsAt, e.endsAt)}
                </td>
                <td>{range(e.breakStartsAt, e.breakEndsAt)}</td>
                <td>{branchName(e.branchId)}</td>
                <td>
                  {can.manageRoster ? (
                    <div className="table-actions">
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => openException(e)}
                        aria-label={`Edit roster for ${name(e.staffId)} on ${monthFmt(e.onDate)}`}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="text-link"
                        disabled={pending}
                        onClick={() =>
                          runInline(
                            () => deleteRosterException({ tenant, exceptionId: e.id, version: e.version }),
                            'Date-specific roster removed',
                          )
                        }
                        aria-label={`Remove roster for ${name(e.staffId)} on ${monthFmt(e.onDate)}`}
                      >
                        Remove
                      </button>
                    </div>
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            ))}
          </DataTable>
          {data.truncated.exceptions ? (
            <p className="tiny muted">Showing the first 500 dates; later ones are not listed.</p>
          ) : null}
        </Card>
        <Card title="Leave & exceptions" subtitle="Approved leave blocks availability">
          <DataTable
            caption="Leave requests"
            columns={['Employee', 'Dates', 'Reason', 'Status', 'Action']}
            rowCount={data.leave.length}
            emptyTitle="No leave requests"
          >
            {data.leave.map((l) => {
              const staff = staffById.get(l.staffId);
              const mine = Boolean(staff?.isMe);
              const canDecide = can.approveLeave && !mine && l.status === 'pending';
              const canCancel =
                (mine || can.approveLeave) &&
                (l.status === 'pending' || l.status === 'approved') &&
                l.endsOn >= data.today;
              return (
                <tr key={l.id}>
                  <td className="primary-col">{name(l.staffId)}</td>
                  <td>
                    {monthFmt(l.startsOn)}
                    {l.endsOn !== l.startsOn ? ` – ${monthFmt(l.endsOn)}` : ''}
                  </td>
                  <td>
                    {l.reason}
                    <div className="tiny muted">
                      {LEAVE_TYPE_LABEL[l.leaveType as keyof typeof LEAVE_TYPE_LABEL] ?? l.leaveType}
                      {l.decisionNote ? ` · ${l.decisionNote}` : ''}
                    </div>
                  </td>
                  <td>
                    <Badge status={l.status} />
                  </td>
                  <td>
                    {canDecide || canCancel ? (
                      <div className="table-actions">
                        {canDecide ? (
                          <>
                            <button
                              type="button"
                              className="text-link"
                              disabled={pending}
                              aria-label={`Approve leave for ${name(l.staffId)}`}
                              onClick={() => {
                                setError(null);
                                setRejecting({ row: l, note: '', decision: 'approved' });
                              }}
                            >
                              Approve
                            </button>
                            <span aria-hidden="true">·</span>
                            <button
                              type="button"
                              className="text-link"
                              disabled={pending}
                              aria-label={`Reject leave for ${name(l.staffId)}`}
                              onClick={() => {
                                setError(null);
                                setRejecting({ row: l, note: '', decision: 'rejected' });
                              }}
                            >
                              Reject
                            </button>
                          </>
                        ) : null}
                        {canDecide && canCancel ? <span aria-hidden="true">·</span> : null}
                        {mine && l.status === 'pending' ? (
                          <span className="tiny muted">Awaiting approval ·</span>
                        ) : null}
                        {canCancel ? (
                          <button
                            type="button"
                            className="text-link"
                            disabled={pending}
                            aria-label={`Cancel leave for ${name(l.staffId)}`}
                            onClick={() =>
                              runInline(
                                () => cancelLeave({ tenant, leaveId: l.id, version: l.version }),
                                'Leave cancelled',
                              )
                            }
                          >
                            Cancel
                          </button>
                        ) : null}
                      </div>
                    ) : mine && l.status === 'pending' ? (
                      <span className="tiny muted">Awaiting approval</span>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              );
            })}
          </DataTable>
          {data.truncated.leave ? (
            <p className="tiny muted">Showing the first 500 requests; others are not listed.</p>
          ) : null}
        </Card>
      </div>

      {can.viewStaff || can.manageStaff ? (
        <>
          <div className="section-gap" />
          <Card
            title="Staff profiles"
            subtitle="Bookable people, their branches and skills. Team accounts and invitations are managed in Team & users."
            extra={
              can.manageStaff ? (
                <Button icon="userplus" size="sm" onClick={() => openProfile(null)}>
                  Add staff profile
                </Button>
              ) : null
            }
          >
            <DataTable
              caption="Staff profiles"
              columns={['Employee', 'Skills', 'Branches', 'Team account', 'Bookable', 'Status', 'Actions']}
              rowCount={data.staff.length}
              emptyTitle="No staff profiles yet"
            >
              {data.staff.map((s) => (
                <tr key={s.id}>
                  <td>
                    <div className="person-cell">
                      <span className="avatar" style={{ background: `${s.colour}22`, color: s.colour }}>
                        {initials(s.displayName)}
                      </span>
                      <span className="primary-col">
                        {s.displayName}
                        <small>{s.title ?? '—'}</small>
                      </span>
                    </div>
                  </td>
                  <td>
                    {s.skills.length
                      ? s.skills.map((k) => (
                          <span key={k} className="pill" style={{ marginRight: 4 }}>
                            {k}
                          </span>
                        ))
                      : '—'}
                  </td>
                  <td>{s.branchIds.map((b) => branchName(b)).join(', ') || '—'}</td>
                  <td>
                    {s.membershipId
                      ? (data.members.find((m) => m.id === s.membershipId)?.name ?? 'Linked')
                      : '—'}
                  </td>
                  <td>{s.bookable ? 'Yes' : 'No'}</td>
                  <td>
                    <Badge status={s.status} />
                  </td>
                  <td>
                    {can.manageStaff ? (
                      <button
                        type="button"
                        className="action-btn"
                        onClick={() => openProfile(s)}
                        aria-label={`Edit ${s.displayName}`}
                        title="Edit staff profile"
                      >
                        <Icon name="edit" size={15} />
                      </button>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </DataTable>
          </Card>
        </>
      ) : null}
      <div className="section-gap" />
      <div className="info-box">
        Booking availability uses the regular weekly shift unless a date-specific roster is published for that
        day. Breaks, days off and approved leave block bookings. Shifts must fall within branch opening hours,
        and one person can’t work two overlapping shifts.
      </div>

      {/* Edit regular shift (weekly hours at one branch) */}
      <Modal
        open={week !== null}
        size="wide"
        title="Edit regular shift"
        subtitle={
          week
            ? `${week.staff.displayName} · ${branchName(week.branchId)} (open ${branchById.get(week.branchId)?.opensAt}–${branchById.get(week.branchId)?.closesAt})`
            : ''
        }
        onClose={() => setWeek(null)}
        footer={
          <>
            <Button variant="" onClick={() => setWeek(null)}>
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={() =>
                week &&
                run(
                  () =>
                    saveStaffWeek({
                      tenant,
                      staffId: week.staff.id,
                      branchId: week.branchId,
                      days: week.days
                        .filter((d) => d.on)
                        .map(({ weekday, startsAt, endsAt, breakStartsAt, breakEndsAt }) => ({
                          weekday,
                          startsAt,
                          endsAt,
                          breakStartsAt,
                          breakEndsAt,
                        })),
                    }),
                  'Regular shift saved',
                  () => setWeek(null),
                )
              }
            >
              Save regular shift
            </Button>
          </>
        }
      >
        {week ? (
          <>
            {week.split ? (
              <div className="warning-box" role="note" style={{ marginBottom: 14 }}>
                This person has split shifts on some days. Saving keeps one shift per day at this branch.
              </div>
            ) : null}
            <div className="table-wrap">
              <table className="data-table" style={{ minWidth: 560 }}>
                <caption className="sr-only">Weekly hours</caption>
                <thead>
                  <tr>
                    {['Day', 'Works', 'Starts', 'Ends', 'Break start', 'Break end'].map((c) => (
                      <th key={c} scope="col">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {week.days.map((d, i) => {
                    const dayName = WEEKDAYS[i]![1];
                    const set = (patch: Partial<WeekDraft['days'][number]>) =>
                      setWeek({ ...week, days: week.days.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
                    return (
                      <tr key={d.weekday}>
                        <th
                          scope="row"
                          className="primary-col"
                          style={{ textTransform: 'none', fontSize: 12, background: 'none' }}
                        >
                          {dayName}
                        </th>
                        <td>
                          <input
                            type="checkbox"
                            checked={d.on}
                            aria-label={`Works on ${dayName}`}
                            onChange={(e) => set({ on: e.target.checked })}
                          />
                        </td>
                        {(['startsAt', 'endsAt', 'breakStartsAt', 'breakEndsAt'] as const).map((k) => (
                          <td key={k}>
                            <input
                              className="input"
                              type="time"
                              value={d[k]}
                              disabled={!d.on}
                              aria-label={`${dayName} ${{ startsAt: 'starts', endsAt: 'ends', breakStartsAt: 'break start', breakEndsAt: 'break end' }[k]}`}
                              onChange={(e) => set({ [k]: e.target.value })}
                            />
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {error ? (
              <p className="field-error" role="alert">
                {error}
              </p>
            ) : null}
          </>
        ) : null}
      </Modal>

      {/* Publish daily shift (date exception) */}
      <Modal
        open={exception !== null}
        title={exception?.exceptionId ? 'Edit published roster' : 'Publish daily shift'}
        subtitle="A date-specific roster replaces the regular weekly shift for that day"
        onClose={() => setException(null)}
        footer={
          <>
            <Button variant="" onClick={() => setException(null)}>
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={() =>
                exception &&
                run(
                  () => saveRosterException({ tenant, ...exception, branchId: exception.branchId || null }),
                  'Daily roster published; future bookings use this schedule',
                  () => setException(null),
                )
              }
            >
              Save published shift
            </Button>
          </>
        }
      >
        {exception ? (
          <form onSubmit={(e) => e.preventDefault()}>
            <div className="form-grid">
              <Field
                type="select"
                name="staffId"
                label="Service provider"
                required
                value={exception.staffId}
                disabled={Boolean(exception.exceptionId)}
                options={activeStaff.map((s) => [s.id, s.displayName] as const)}
                onChange={(e) => {
                  const s = staffById.get(e.target.value);
                  setException({ ...exception, staffId: e.target.value, branchId: s?.branchIds[0] ?? '' });
                }}
              />
              <Field
                type="date"
                name="onDate"
                label="Roster date"
                required
                min={data.today}
                value={exception.onDate}
                onChange={(e) => setException({ ...exception, onDate: e.target.value })}
              />
              <Field
                type="select"
                name="kind"
                label="Roster type"
                required
                value={exception.kind}
                options={[
                  ['shift', 'Working shift'],
                  ['day_off', 'Day off'],
                ]}
                onChange={(e) =>
                  setException({ ...exception, kind: e.target.value as ExceptionDraft['kind'] })
                }
              />
              {exception.kind === 'shift' ? (
                <>
                  <Field
                    type="select"
                    name="branchId"
                    label="Branch"
                    required
                    value={exception.branchId}
                    options={(staffById.get(exception.staffId)?.branchIds ?? []).map(
                      (b) => [b, branchName(b)] as const,
                    )}
                    onChange={(e) => setException({ ...exception, branchId: e.target.value })}
                  />
                  <Field
                    type="time"
                    name="startsAt"
                    label="Shift starts"
                    required
                    value={exception.startsAt}
                    onChange={(e) => setException({ ...exception, startsAt: e.target.value })}
                  />
                  <Field
                    type="time"
                    name="endsAt"
                    label="Regular shift ends"
                    required
                    value={exception.endsAt}
                    onChange={(e) => setException({ ...exception, endsAt: e.target.value })}
                  />
                  <Field
                    type="time"
                    name="breakStartsAt"
                    label="Break start"
                    value={exception.breakStartsAt}
                    onChange={(e) => setException({ ...exception, breakStartsAt: e.target.value })}
                  />
                  <Field
                    type="time"
                    name="breakEndsAt"
                    label="Break end"
                    value={exception.breakEndsAt}
                    onChange={(e) => setException({ ...exception, breakEndsAt: e.target.value })}
                  />
                </>
              ) : null}
              <Field
                name="note"
                label="Note"
                className="full"
                maxLength={200}
                value={exception.note}
                onChange={(e) => setException({ ...exception, note: e.target.value })}
              />
            </div>
            <div className="section-gap" />
            <div className="warning-box">
              Medical capacity and extended-shift controls arrive with business settings. Normal provider and
              resource clashes are always blocked.
            </div>
            {error ? (
              <p className="field-error" role="alert">
                {error}
              </p>
            ) : null}
          </form>
        ) : null}
      </Modal>

      {/* Leave request */}
      <Modal
        open={leave !== null}
        title="Leave request"
        subtitle="Approved time off prevents staff bookings"
        onClose={() => setLeave(null)}
        footer={
          <>
            <Button variant="" onClick={() => setLeave(null)}>
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={() =>
                leave &&
                run(
                  () => requestLeave({ tenant, ...leave }),
                  'Leave request submitted',
                  () => setLeave(null),
                )
              }
            >
              Submit request
            </Button>
          </>
        }
      >
        {leave ? (
          <form onSubmit={(e) => e.preventDefault()}>
            <div className="form-grid">
              <Field
                type="select"
                name="staffId"
                label="Employee"
                required
                value={leave.staffId}
                options={leaveCandidates.map(
                  (s) => [s.id, s.isMe ? `${s.displayName} (me)` : s.displayName] as const,
                )}
                onChange={(e) => setLeave({ ...leave, staffId: e.target.value })}
              />
              <Field
                type="select"
                name="leaveType"
                label="Leave type"
                required
                value={leave.leaveType}
                options={LEAVE_TYPES.map((t) => [t, LEAVE_TYPE_LABEL[t]] as const)}
                onChange={(e) => setLeave({ ...leave, leaveType: e.target.value as LeaveDraft['leaveType'] })}
              />
              <Field
                type="date"
                name="startsOn"
                label="Leave start"
                required
                min={data.today}
                value={leave.startsOn}
                onChange={(e) =>
                  setLeave({
                    ...leave,
                    startsOn: e.target.value,
                    endsOn: leave.endsOn < e.target.value ? e.target.value : leave.endsOn,
                  })
                }
              />
              <Field
                type="date"
                name="endsOn"
                label="Leave end"
                required
                min={leave.startsOn}
                value={leave.endsOn}
                onChange={(e) => setLeave({ ...leave, endsOn: e.target.value })}
              />
              <Field
                name="reason"
                label="Reason"
                required
                className="full"
                maxLength={300}
                value={leave.reason}
                onChange={(e) => setLeave({ ...leave, reason: e.target.value })}
              />
            </div>
            <div className="section-gap" />
            <div className="info-box">
              Requests start as pending. A manager with leave approval rights decides them; nobody can approve
              their own leave.
            </div>
            {error ? (
              <p className="field-error" role="alert">
                {error}
              </p>
            ) : null}
          </form>
        ) : null}
      </Modal>

      {/* Reject leave */}
      <Modal
        open={rejecting !== null}
        size="narrow"
        title={rejecting?.decision === 'approved' ? 'Approve leave request?' : 'Reject leave request?'}
        subtitle={rejecting ? `${name(rejecting.row.staffId)} · ${monthFmt(rejecting.row.startsOn)}` : ''}
        onClose={() => setRejecting(null)}
        footer={
          <>
            <Button variant="" onClick={() => setRejecting(null)}>
              Keep pending
            </Button>
            <Button
              variant={rejecting?.decision === 'approved' ? 'primary' : 'danger'}
              disabled={pending}
              onClick={() =>
                rejecting &&
                run(
                  () =>
                    decideLeave({
                      tenant,
                      leaveId: rejecting.row.id,
                      version: rejecting.row.version,
                      decision: rejecting.decision,
                      note: rejecting.note,
                    }),
                  rejecting.decision === 'approved' ? 'Leave approved' : 'Leave rejected',
                  () => setRejecting(null),
                )
              }
            >
              {rejecting?.decision === 'approved' ? 'Approve request' : 'Reject request'}
            </Button>
          </>
        }
      >
        {rejecting ? (
          <>
            <Field
              type="textarea"
              name="note"
              label="Note for the employee (optional)"
              maxLength={300}
              value={rejecting.note}
              onChange={(e) => setRejecting({ ...rejecting, note: e.target.value })}
            />
            {error ? (
              <p className="field-error" role="alert">
                {error}
              </p>
            ) : null}
          </>
        ) : null}
      </Modal>

      {/* Staff profile */}
      <Modal
        open={profile !== null}
        title={profile?.staffId ? 'Edit staff profile' : 'Add staff profile'}
        subtitle="Bookable person, branches and skills"
        onClose={() => setProfile(null)}
        footer={
          <>
            <Button variant="" onClick={() => setProfile(null)}>
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={() =>
                profile &&
                run(
                  () =>
                    saveStaffProfile({
                      tenant,
                      staffId: profile.staffId,
                      version: profile.version,
                      displayName: profile.displayName,
                      title: profile.title,
                      colour: profile.colour,
                      skills: profile.skills
                        .split(',')
                        .map((k) => k.trim())
                        .filter(Boolean),
                      bookable: profile.bookable,
                      status: profile.status,
                      membershipId: profile.membershipId || null,
                      branchIds: [...profile.branchIds],
                    }),
                  profile.staffId ? 'Staff profile saved' : 'Staff profile created',
                  () => setProfile(null),
                )
              }
            >
              {profile?.staffId ? 'Save profile' : 'Create profile'}
            </Button>
          </>
        }
      >
        {profile ? (
          <form onSubmit={(e) => e.preventDefault()}>
            <div className="form-grid">
              <Field
                name="displayName"
                label="Employee name"
                required
                maxLength={80}
                value={profile.displayName}
                onChange={(e) => setProfile({ ...profile, displayName: e.target.value })}
              />
              <Field
                name="title"
                label="Specialty / job title"
                maxLength={80}
                value={profile.title}
                onChange={(e) => setProfile({ ...profile, title: e.target.value })}
              />
              <Field
                name="skills"
                label="Skills"
                hint="Separate with commas (up to 12)"
                value={profile.skills}
                onChange={(e) => setProfile({ ...profile, skills: e.target.value })}
              />
              <Field
                type="select"
                name="colour"
                label="Calendar colour"
                value={profile.colour}
                options={STAFF_COLOURS.map((c) => [c, COLOUR_NAMES[c] ?? c] as const)}
                onChange={(e) => setProfile({ ...profile, colour: e.target.value })}
              />
              <Field
                type="select"
                name="membershipId"
                label="Team account"
                hint="Linked people see their own schedule and can request leave"
                value={profile.membershipId}
                options={[['', 'Not linked'] as const, ...data.members.map((m) => [m.id, m.name] as const)]}
                onChange={(e) => setProfile({ ...profile, membershipId: e.target.value })}
              />
              <Field
                type="select"
                name="status"
                label="Status"
                required
                value={profile.status}
                options={[
                  ['active', 'Active'],
                  ['inactive', 'Inactive'],
                ]}
                onChange={(e) => setProfile({ ...profile, status: e.target.value as ProfileDraft['status'] })}
              />
              <fieldset className="full" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="detail-label">Branches *</legend>
                <div className="grid two" style={{ gap: 10, marginTop: 8 }}>
                  {data.branches.map((b) => {
                    const checked = profile.branchIds.has(b.id);
                    const outOfScope = !data.staffBranchScope.includes(b.id);
                    return (
                      <label
                        key={b.id}
                        className="permission-choice"
                        style={outOfScope && !checked ? { opacity: 0.55, cursor: 'not-allowed' } : undefined}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={outOfScope && !checked}
                          onChange={() => {
                            const next = new Set(profile.branchIds);
                            if (checked) next.delete(b.id);
                            else next.add(b.id);
                            setProfile({ ...profile, branchIds: next });
                          }}
                        />
                        <span>
                          <strong>{b.name}</strong>
                          <small>
                            Open {b.opensAt}–{b.closesAt}
                            {outOfScope ? ' · Not in your scope' : ''}
                          </small>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
              <label className="permission-choice full">
                <input
                  type="checkbox"
                  checked={profile.bookable}
                  onChange={(e) => setProfile({ ...profile, bookable: e.target.checked })}
                />
                <span>
                  <strong>Bookable for appointments</strong>
                  <small>Customers can be booked with this person when they are rostered</small>
                </span>
              </label>
            </div>
            {error ? (
              <p className="field-error" role="alert">
                {error}
              </p>
            ) : null}
          </form>
        ) : null}
      </Modal>
    </>
  );
}
