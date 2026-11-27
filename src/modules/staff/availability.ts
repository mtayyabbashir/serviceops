/**
 * Availability building block (FEAT-012, used by FEAT-014 booking). Pure functions, no framework or
 * database imports. Mirrors `private.staff_working_windows` in the FEAT-012 migration:
 *
 * 1. an inactive person has no working time;
 * 2. approved leave covering the local date blocks the whole day (pending/rejected/cancelled do not);
 * 3. a date exception REPLACES the weekly hours for that date (BR-BK-05): `day_off` means no work,
 *    `shift` rows are the only working time that day;
 * 4. otherwise the regular weekly hours of that ISO weekday apply;
 * 5. breaks are cut out; branches the person no longer works at, or that are suspended, give nothing;
 * 6. local times are converted to instants in each branch's time zone (Asia/Karachi: UTC+5, no DST).
 *
 * Overlapping input (which the database forbids) is merged per branch rather than double counted.
 */

/** `YYYY-MM-DD` in the branch's local calendar. */
export type LocalDate = string;
/** `HH:MM` or `HH:MM:SS` (Postgres `time`), `24:00` allowed as an end time. */
export type LocalTime = string;

export interface ShiftTimes {
  branchId: string;
  startsAt: LocalTime;
  endsAt: LocalTime;
  breakStartsAt?: LocalTime | null;
  breakEndsAt?: LocalTime | null;
}

export interface WeeklyShift extends ShiftTimes {
  /** ISO weekday: 1 = Monday … 7 = Sunday. */
  weekday: number;
}

export type RosterException =
  | ({ onDate: LocalDate; kind: 'shift' } & ShiftTimes)
  | { onDate: LocalDate; kind: 'day_off' };

export interface LeaveBlock {
  startsOn: LocalDate;
  endsOn: LocalDate;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
}

export interface BranchInfo {
  id: string;
  timeZone: string;
  active: boolean;
}

export interface StaffSchedule {
  status: 'active' | 'inactive';
  branches: readonly BranchInfo[];
  weekly: readonly WeeklyShift[];
  exceptions: readonly RosterException[];
  leave: readonly LeaveBlock[];
}

/** Local working interval in minutes since local midnight, end exclusive. */
export interface LocalInterval {
  branchId: string;
  startMinute: number;
  endMinute: number;
}

export interface WorkingWindow {
  branchId: string;
  start: Date;
  end: Date;
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^(\d{2}):(\d{2})(?::(\d{2}))?$/;

function parseDate(date: LocalDate): { y: number; m: number; d: number } {
  const match = DATE_RE.exec(date);
  if (!match) throw new RangeError(`Invalid local date: ${date}`);
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d)
    throw new RangeError(`Invalid local date: ${date}`);
  return { y, m, d };
}

/** Minutes since midnight for `HH:MM[:SS]` (seconds are ignored); `24:00` = 1440. */
export function timeToMinutes(time: LocalTime): number {
  const match = TIME_RE.exec(time);
  if (!match) throw new RangeError(`Invalid local time: ${time}`);
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h === 24 && m === 0) return 1440;
  if (h > 23 || m > 59) throw new RangeError(`Invalid local time: ${time}`);
  return h * 60 + m;
}

/** `HH:MM` for minutes since midnight. */
export function minutesToTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** ISO weekday (1 = Monday … 7 = Sunday) of a local calendar date. */
export function isoWeekday(date: LocalDate): number {
  const { y, m, d } = parseDate(date);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return day === 0 ? 7 : day;
}

/** Adds whole days to a local calendar date. */
export function addDays(date: LocalDate, days: number): LocalDate {
  const { y, m, d } = parseDate(date);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** The local calendar date of an instant in a time zone (e.g. "today" in Asia/Karachi). */
export function localDateOf(instant: Date, timeZone: string): LocalDate {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function offsetMinutes(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return Math.round((asUtc - Math.floor(instant / 1000) * 1000) / 60000);
}

/**
 * The instant at which the wall clock in `timeZone` shows `date` + `minutes`. Two passes so zones with
 * daylight saving resolve correctly away from the transition; Asia/Karachi has a fixed +05:00 offset.
 */
export function zonedTimeToInstant(date: LocalDate, minutes: number, timeZone: string): Date {
  const { y, m, d } = parseDate(date);
  const wall = Date.UTC(y, m - 1, d, 0, minutes);
  let instant = wall - offsetMinutes(wall, timeZone) * 60000;
  instant = wall - offsetMinutes(instant, timeZone) * 60000;
  return new Date(instant);
}

function shiftPieces(shift: ShiftTimes): LocalInterval[] {
  const start = timeToMinutes(shift.startsAt);
  const end = timeToMinutes(shift.endsAt);
  if (end <= start) return [];
  const hasBreak = shift.breakStartsAt && shift.breakEndsAt;
  if (!hasBreak) return [{ branchId: shift.branchId, startMinute: start, endMinute: end }];
  const breakStart = Math.max(start, timeToMinutes(shift.breakStartsAt!));
  const breakEnd = Math.min(end, timeToMinutes(shift.breakEndsAt!));
  if (breakEnd <= breakStart) return [{ branchId: shift.branchId, startMinute: start, endMinute: end }];
  return [
    { branchId: shift.branchId, startMinute: start, endMinute: breakStart },
    { branchId: shift.branchId, startMinute: breakEnd, endMinute: end },
  ].filter((p) => p.endMinute > p.startMinute);
}

/** Merges overlapping or touching intervals of the same branch; output sorted by start. */
export function mergeIntervals(intervals: readonly LocalInterval[]): LocalInterval[] {
  const byBranch = new Map<string, LocalInterval[]>();
  for (const i of intervals) byBranch.set(i.branchId, [...(byBranch.get(i.branchId) ?? []), i]);
  const merged: LocalInterval[] = [];
  for (const list of byBranch.values()) {
    const sorted = [...list].sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute);
    let current: LocalInterval | null = null;
    for (const i of sorted) {
      if (current && i.startMinute <= current.endMinute) {
        current.endMinute = Math.max(current.endMinute, i.endMinute);
      } else {
        current = { ...i };
        merged.push(current);
      }
    }
  }
  return merged.sort((a, b) => a.startMinute - b.startMinute || a.branchId.localeCompare(b.branchId));
}

/** True when approved leave covers the local date (whole days, D12-5). */
export function onApprovedLeave(leave: readonly LeaveBlock[], date: LocalDate): boolean {
  parseDate(date);
  return leave.some((l) => l.status === 'approved' && l.startsOn <= date && date <= l.endsOn);
}

/** Working time of the day in local minutes (rules 1–5 above). */
export function localWorkingIntervals(schedule: StaffSchedule, date: LocalDate): LocalInterval[] {
  if (schedule.status !== 'active') return [];
  if (onApprovedLeave(schedule.leave, date)) return [];
  const usable = new Set(schedule.branches.filter((b) => b.active).map((b) => b.id));
  const today = schedule.exceptions.filter((e) => e.onDate === date);
  let shifts: ShiftTimes[];
  if (today.length > 0) {
    if (today.some((e) => e.kind === 'day_off')) return [];
    shifts = today.filter((e): e is Extract<RosterException, { kind: 'shift' }> => e.kind === 'shift');
  } else {
    const weekday = isoWeekday(date);
    shifts = schedule.weekly.filter((w) => w.weekday === weekday);
  }
  return mergeIntervals(shifts.filter((s) => usable.has(s.branchId)).flatMap(shiftPieces));
}

/** Working windows of the day as instants, in each branch's time zone. */
export function workingWindows(schedule: StaffSchedule, date: LocalDate): WorkingWindow[] {
  const zones = new Map(schedule.branches.map((b) => [b.id, b.timeZone]));
  return localWorkingIntervals(schedule, date)
    .map((i) => {
      const zone = zones.get(i.branchId) ?? 'Asia/Karachi';
      return {
        branchId: i.branchId,
        start: zonedTimeToInstant(date, i.startMinute, zone),
        end: zonedTimeToInstant(date, i.endMinute, zone),
      };
    })
    .sort((a, b) => a.start.getTime() - b.start.getTime());
}

/** True when [start, end) lies entirely inside one working window (FEAT-014 slot check). */
export function isWithinWorkingTime(
  windows: readonly WorkingWindow[],
  start: Date,
  end: Date,
  branchId?: string,
): boolean {
  if (end.getTime() <= start.getTime()) return false;
  return windows.some(
    (w) =>
      (branchId === undefined || w.branchId === branchId) &&
      w.start.getTime() <= start.getTime() &&
      end.getTime() <= w.end.getTime(),
  );
}
