import { describe, expect, it } from 'vitest';
import {
  addDays,
  isWithinWorkingTime,
  isoWeekday,
  localDateOf,
  localWorkingIntervals,
  mergeIntervals,
  minutesToTime,
  onApprovedLeave,
  timeToMinutes,
  workingWindows,
  zonedTimeToInstant,
  type StaffSchedule,
} from '@/modules/staff/availability';

const DHA = 'branch-dha';
const GULBERG = 'branch-gulberg';
const KHI = 'Asia/Karachi';

function schedule(overrides: Partial<StaffSchedule> = {}): StaffSchedule {
  return {
    status: 'active',
    branches: [
      { id: DHA, timeZone: KHI, active: true },
      { id: GULBERG, timeZone: KHI, active: true },
    ],
    // Monday–Saturday 09:00–18:00 with 13:00–14:00 lunch at DHA; Sunday off.
    weekly: [1, 2, 3, 4, 5, 6].map((weekday) => ({
      branchId: DHA,
      weekday,
      startsAt: '09:00:00',
      endsAt: '18:00:00',
      breakStartsAt: '13:00:00',
      breakEndsAt: '14:00:00',
    })),
    exceptions: [],
    leave: [],
    ...overrides,
  };
}

const iso = (windows: { branchId: string; start: Date; end: Date }[]) =>
  windows.map((w) => `${w.branchId} ${w.start.toISOString()}–${w.end.toISOString()}`);

// 2026-11-30 is a Monday; 2026-11-29 a Sunday.
const MONDAY = '2026-11-30';
const SUNDAY = '2026-11-29';

describe('time helpers', () => {
  it('parses and formats local times', () => {
    expect(timeToMinutes('09:30')).toBe(570);
    expect(timeToMinutes('09:30:59')).toBe(570);
    expect(timeToMinutes('00:00')).toBe(0);
    expect(timeToMinutes('24:00')).toBe(1440);
    expect(minutesToTime(570)).toBe('09:30');
    expect(minutesToTime(0)).toBe('00:00');
    for (const bad of ['9:30', '24:01', '23:60', '25:00', 'noon', ''])
      expect(() => timeToMinutes(bad)).toThrow(RangeError);
  });

  it('computes ISO weekdays and adds days across month and year ends', () => {
    expect(isoWeekday(MONDAY)).toBe(1);
    expect(isoWeekday(SUNDAY)).toBe(7);
    expect(isoWeekday('2028-02-29')).toBe(2);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    for (const bad of ['2026-02-30', '2026-13-01', '30-11-2026', '2026-11-3'])
      expect(() => isoWeekday(bad)).toThrow(RangeError);
  });

  it('Karachi is UTC+5 all year (no daylight saving)', () => {
    for (const date of ['2026-01-15', '2026-03-29', '2026-06-21', '2026-10-25', '2026-12-31'])
      expect(zonedTimeToInstant(date, 9 * 60, KHI).toISOString()).toBe(`${date}T04:00:00.000Z`);
  });

  it('local midnight in Karachi is 19:00 UTC on the previous calendar day', () => {
    expect(zonedTimeToInstant('2027-01-01', 0, KHI).toISOString()).toBe('2026-12-31T19:00:00.000Z');
    expect(zonedTimeToInstant('2026-12-31', 1440, KHI).toISOString()).toBe('2026-12-31T19:00:00.000Z');
  });

  it('resolves daylight-saving zones on both sides of a transition', () => {
    // Europe/London: GMT in January, BST (+1) in July.
    expect(zonedTimeToInstant('2026-01-10', 9 * 60, 'Europe/London').toISOString()).toBe(
      '2026-01-10T09:00:00.000Z',
    );
    expect(zonedTimeToInstant('2026-07-10', 9 * 60, 'Europe/London').toISOString()).toBe(
      '2026-07-10T08:00:00.000Z',
    );
  });

  it('finds the local date of an instant near midnight', () => {
    expect(localDateOf(new Date('2026-11-29T18:59:59Z'), KHI)).toBe('2026-11-29');
    expect(localDateOf(new Date('2026-11-29T19:00:00Z'), KHI)).toBe('2026-11-30');
  });
});

describe('weekly hours', () => {
  it('splits the day around the break and converts to Karachi instants', () => {
    expect(iso(workingWindows(schedule(), MONDAY))).toEqual([
      `${DHA} 2026-11-30T04:00:00.000Z–2026-11-30T08:00:00.000Z`,
      `${DHA} 2026-11-30T09:00:00.000Z–2026-11-30T13:00:00.000Z`,
    ]);
  });

  it('has no working time on the weekly day off', () => {
    expect(workingWindows(schedule(), SUNDAY)).toEqual([]);
  });

  it('supports split shifts at two branches on the same day', () => {
    const s = schedule({
      weekly: [
        { branchId: DHA, weekday: 1, startsAt: '09:00', endsAt: '12:00' },
        { branchId: GULBERG, weekday: 1, startsAt: '15:00', endsAt: '20:00' },
      ],
    });
    expect(localWorkingIntervals(s, MONDAY)).toEqual([
      { branchId: DHA, startMinute: 540, endMinute: 720 },
      { branchId: GULBERG, startMinute: 900, endMinute: 1200 },
    ]);
  });

  it('a shift starting at local midnight belongs to that local date (previous UTC day)', () => {
    const s = schedule({ weekly: [{ branchId: DHA, weekday: 1, startsAt: '00:00', endsAt: '02:00' }] });
    expect(iso(workingWindows(s, MONDAY))).toEqual([
      `${DHA} 2026-11-29T19:00:00.000Z–2026-11-29T21:00:00.000Z`,
    ]);
  });

  it('a shift ending at 24:00 ends at the next local midnight', () => {
    const s = schedule({ weekly: [{ branchId: DHA, weekday: 1, startsAt: '20:00', endsAt: '24:00' }] });
    expect(iso(workingWindows(s, MONDAY))).toEqual([
      `${DHA} 2026-11-30T15:00:00.000Z–2026-11-30T19:00:00.000Z`,
    ]);
  });

  it('ignores branches the person no longer works at, and suspended branches', () => {
    const s = schedule({
      branches: [
        { id: DHA, timeZone: KHI, active: false },
        { id: GULBERG, timeZone: KHI, active: true },
      ],
      weekly: [
        { branchId: DHA, weekday: 1, startsAt: '09:00', endsAt: '12:00' },
        { branchId: 'removed-branch', weekday: 1, startsAt: '13:00', endsAt: '14:00' },
        { branchId: GULBERG, weekday: 1, startsAt: '15:00', endsAt: '16:00' },
      ],
    });
    expect(localWorkingIntervals(s, MONDAY)).toEqual([
      { branchId: GULBERG, startMinute: 900, endMinute: 960 },
    ]);
  });

  it('an inactive person has no working time', () => {
    expect(workingWindows(schedule({ status: 'inactive' }), MONDAY)).toEqual([]);
  });

  it('ignores inverted shifts and a break outside the shift', () => {
    const s = schedule({
      weekly: [
        { branchId: DHA, weekday: 1, startsAt: '12:00', endsAt: '09:00' },
        {
          branchId: DHA,
          weekday: 1,
          startsAt: '14:00',
          endsAt: '16:00',
          breakStartsAt: '17:00',
          breakEndsAt: '18:00',
        },
      ],
    });
    expect(localWorkingIntervals(s, MONDAY)).toEqual([{ branchId: DHA, startMinute: 840, endMinute: 960 }]);
  });

  it('a break touching the start of the shift leaves one piece', () => {
    const s = schedule({
      weekly: [
        {
          branchId: DHA,
          weekday: 1,
          startsAt: '09:00',
          endsAt: '12:00',
          breakStartsAt: '09:00',
          breakEndsAt: '10:00',
        },
      ],
    });
    expect(localWorkingIntervals(s, MONDAY)).toEqual([{ branchId: DHA, startMinute: 600, endMinute: 720 }]);
  });
});

describe('date exceptions (published roster overrides the weekly shift)', () => {
  it('a published shift replaces the weekly hours for that date only', () => {
    const s = schedule({
      exceptions: [
        {
          onDate: MONDAY,
          kind: 'shift',
          branchId: DHA,
          startsAt: '12:00',
          endsAt: '20:00',
          breakStartsAt: '15:00',
          breakEndsAt: '15:30',
        },
      ],
    });
    expect(localWorkingIntervals(s, MONDAY)).toEqual([
      { branchId: DHA, startMinute: 720, endMinute: 900 },
      { branchId: DHA, startMinute: 930, endMinute: 1200 },
    ]);
    expect(localWorkingIntervals(s, addDays(MONDAY, 1))).toEqual([
      { branchId: DHA, startMinute: 540, endMinute: 780 },
      { branchId: DHA, startMinute: 840, endMinute: 1080 },
    ]);
  });

  it('a published shift on the weekly day off makes it a working day', () => {
    const s = schedule({
      exceptions: [{ onDate: SUNDAY, kind: 'shift', branchId: GULBERG, startsAt: '10:00', endsAt: '14:00' }],
    });
    expect(iso(workingWindows(s, SUNDAY))).toEqual([
      `${GULBERG} 2026-11-29T05:00:00.000Z–2026-11-29T09:00:00.000Z`,
    ]);
  });

  it('a day off removes the whole day, even with other exceptions for the date', () => {
    const s = schedule({
      exceptions: [
        { onDate: MONDAY, kind: 'shift', branchId: DHA, startsAt: '10:00', endsAt: '12:00' },
        { onDate: MONDAY, kind: 'day_off' },
      ],
    });
    expect(workingWindows(s, MONDAY)).toEqual([]);
  });

  it('overlapping exceptions are merged, not double counted', () => {
    const s = schedule({
      exceptions: [
        { onDate: MONDAY, kind: 'shift', branchId: DHA, startsAt: '09:00', endsAt: '13:00' },
        { onDate: MONDAY, kind: 'shift', branchId: DHA, startsAt: '12:00', endsAt: '15:00' },
        { onDate: MONDAY, kind: 'shift', branchId: DHA, startsAt: '15:00', endsAt: '16:00' },
      ],
    });
    expect(localWorkingIntervals(s, MONDAY)).toEqual([{ branchId: DHA, startMinute: 540, endMinute: 960 }]);
  });

  it('an exception at a branch the person no longer works at gives no time (and does not fall back)', () => {
    const s = schedule({
      exceptions: [
        { onDate: MONDAY, kind: 'shift', branchId: 'removed-branch', startsAt: '09:00', endsAt: '12:00' },
      ],
    });
    expect(workingWindows(s, MONDAY)).toEqual([]);
  });
});

describe('leave', () => {
  it('approved leave blocks every covered date, inclusive of both ends', () => {
    const s = schedule({ leave: [{ startsOn: MONDAY, endsOn: addDays(MONDAY, 2), status: 'approved' }] });
    expect(workingWindows(s, MONDAY)).toEqual([]);
    expect(workingWindows(s, addDays(MONDAY, 2))).toEqual([]);
    expect(workingWindows(s, addDays(MONDAY, 3))).toHaveLength(2);
    expect(workingWindows(s, addDays(MONDAY, -1))).toEqual([]); // Sunday anyway
    expect(workingWindows(s, addDays(MONDAY, -2))).toHaveLength(2);
  });

  it('pending, rejected and cancelled leave do not block', () => {
    for (const status of ['pending', 'rejected', 'cancelled'] as const)
      expect(
        workingWindows(schedule({ leave: [{ startsOn: MONDAY, endsOn: MONDAY, status }] }), MONDAY),
      ).toHaveLength(2);
  });

  it('approved leave beats a published shift on the same date', () => {
    const s = schedule({
      exceptions: [{ onDate: MONDAY, kind: 'shift', branchId: DHA, startsAt: '09:00', endsAt: '12:00' }],
      leave: [{ startsOn: MONDAY, endsOn: MONDAY, status: 'approved' }],
    });
    expect(workingWindows(s, MONDAY)).toEqual([]);
  });

  it('leave across a year end', () => {
    const leave = [{ startsOn: '2026-12-31', endsOn: '2027-01-01', status: 'approved' as const }];
    expect(onApprovedLeave(leave, '2026-12-31')).toBe(true);
    expect(onApprovedLeave(leave, '2027-01-01')).toBe(true);
    expect(onApprovedLeave(leave, '2027-01-02')).toBe(false);
    expect(onApprovedLeave(leave, '2026-12-30')).toBe(false);
  });
});

describe('merge and slot checks', () => {
  it('merges touching intervals per branch and keeps branches apart', () => {
    expect(
      mergeIntervals([
        { branchId: GULBERG, startMinute: 600, endMinute: 660 },
        { branchId: DHA, startMinute: 540, endMinute: 600 },
        { branchId: DHA, startMinute: 600, endMinute: 660 },
        { branchId: GULBERG, startMinute: 650, endMinute: 700 },
      ]),
    ).toEqual([
      { branchId: DHA, startMinute: 540, endMinute: 660 },
      { branchId: GULBERG, startMinute: 600, endMinute: 700 },
    ]);
  });

  it('a slot must fit entirely inside one window (not across the break)', () => {
    const windows = workingWindows(schedule(), MONDAY);
    const at = (hhmm: string) => zonedTimeToInstant(MONDAY, timeToMinutes(hhmm), KHI);
    expect(isWithinWorkingTime(windows, at('09:00'), at('09:30'))).toBe(true);
    expect(isWithinWorkingTime(windows, at('12:30'), at('13:00'))).toBe(true);
    expect(isWithinWorkingTime(windows, at('12:45'), at('13:15'))).toBe(false);
    expect(isWithinWorkingTime(windows, at('17:45'), at('18:15'))).toBe(false);
    expect(isWithinWorkingTime(windows, at('08:30'), at('09:00'))).toBe(false);
    expect(isWithinWorkingTime(windows, at('10:00'), at('10:00'))).toBe(false);
    expect(isWithinWorkingTime(windows, at('10:00'), at('10:30'), GULBERG)).toBe(false);
    expect(isWithinWorkingTime(windows, at('10:00'), at('10:30'), DHA)).toBe(true);
  });

  it('rejects malformed dates', () => {
    expect(() => workingWindows(schedule(), '2026-02-30')).toThrow(RangeError);
  });
});

// Same fixtures and expectations as the "parity" cases in supabase/tests/090_staff_rosters_leave.test.sql.
describe('SQL parity (private.staff_working_windows)', () => {
  const WED = '2026-12-02';
  const THU = '2026-12-03';
  const s = schedule({
    weekly: [
      { branchId: DHA, weekday: 3, startsAt: '09:00', endsAt: '13:00' },
      { branchId: DHA, weekday: 3, startsAt: '13:00', endsAt: '17:00' },
      {
        branchId: DHA,
        weekday: 4,
        startsAt: '09:00',
        endsAt: '18:00',
        breakStartsAt: '13:00',
        breakEndsAt: '14:00',
      },
    ],
  });
  const local = (date: string) =>
    localWorkingIntervals(s, date).map(
      (i) => `${minutesToTime(i.startMinute)}-${minutesToTime(i.endMinute)}`,
    );
  it('touching split shifts merge into one window', () => expect(local(WED)).toEqual(['09:00-17:00']));
  it('a break splits the shift into two windows', () =>
    expect(local(THU)).toEqual(['09:00-13:00', '14:00-18:00']));
});
