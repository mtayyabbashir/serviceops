import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { WORKSPACE_NAVIGATION, filterNavigation } from '@/modules/access/navigation';
import type { PermissionCode } from '@/modules/access/permissions';
import { STAFF_ERROR_KEYS, bookingConflictMessage, staffErrorMessage } from '@/modules/staff/errors';
import {
  leaveRequestSchema,
  rosterExceptionSchema,
  staffProfileSchema,
  staffWeekSchema,
} from '@/modules/staff/schema';

const T = 'elmwood-dental';
const STAFF = '51200000-0000-4000-8000-000000000001';
const BRANCH = '11111111-0000-4000-8000-0000000000b1';

describe('FEAT-012 input validation', () => {
  it('weekly hours: end after start, break inside the shift, both break times or neither', () => {
    const day = (d: Record<string, unknown>) =>
      staffWeekSchema.safeParse({
        tenant: T,
        staffId: STAFF,
        branchId: BRANCH,
        days: [{ weekday: 1, startsAt: '09:00', endsAt: '18:00', breakStartsAt: '', breakEndsAt: '', ...d }],
      }).success;
    expect(day({})).toBe(true);
    expect(day({ breakStartsAt: '13:00', breakEndsAt: '14:00' })).toBe(true);
    expect(day({ endsAt: '09:00' })).toBe(false);
    expect(day({ breakStartsAt: '13:00' })).toBe(false);
    expect(day({ breakStartsAt: '17:30', breakEndsAt: '18:30' })).toBe(false);
    expect(day({ weekday: 8 })).toBe(false);
    expect(day({ startsAt: '9:00' })).toBe(false);
    expect(day({ startsAt: '24:00' })).toBe(false);
  });

  it('date exceptions: a shift needs a branch and times; a day off does not', () => {
    const base = {
      tenant: T,
      staffId: STAFF,
      exceptionId: null,
      version: null,
      onDate: '2026-12-10',
      branchId: BRANCH,
      startsAt: '10:00',
      endsAt: '14:00',
      breakStartsAt: '',
      breakEndsAt: '',
      note: '',
    };
    expect(rosterExceptionSchema.safeParse({ ...base, kind: 'shift' }).success).toBe(true);
    expect(rosterExceptionSchema.safeParse({ ...base, kind: 'shift', branchId: null }).success).toBe(false);
    expect(rosterExceptionSchema.safeParse({ ...base, kind: 'shift', startsAt: '' }).success).toBe(false);
    expect(
      rosterExceptionSchema.safeParse({ ...base, kind: 'day_off', branchId: null, startsAt: '', endsAt: '' })
        .success,
    ).toBe(true);
    expect(rosterExceptionSchema.safeParse({ ...base, kind: 'shift', onDate: '2026-02-30' }).success).toBe(
      false,
    );
  });

  it('leave: end not before start, reason required, known type', () => {
    const base = {
      tenant: T,
      staffId: STAFF,
      leaveType: 'annual',
      startsOn: '2026-12-10',
      endsOn: '2026-12-11',
      reason: 'Trip',
    };
    expect(leaveRequestSchema.safeParse(base).success).toBe(true);
    expect(leaveRequestSchema.safeParse({ ...base, endsOn: '2026-12-09' }).success).toBe(false);
    expect(leaveRequestSchema.safeParse({ ...base, reason: ' ' }).success).toBe(false);
    expect(leaveRequestSchema.safeParse({ ...base, leaveType: 'holiday' }).success).toBe(false);
  });

  it('staff profile: at least one branch, colour normalised, at most 12 skills', () => {
    const base = {
      tenant: T,
      staffId: null,
      version: null,
      displayName: ' Dr. New ',
      title: '',
      colour: '#12877F',
      skills: ['A'],
      bookable: true,
      status: 'active',
      membershipId: null,
      branchIds: [BRANCH],
    };
    const ok = staffProfileSchema.safeParse(base);
    expect(ok.success && ok.data.colour).toBe('#12877f');
    expect(ok.success && ok.data.displayName).toBe('Dr. New');
    expect(staffProfileSchema.safeParse({ ...base, branchIds: [] }).success).toBe(false);
    expect(staffProfileSchema.safeParse({ ...base, colour: 'red' }).success).toBe(false);
    expect(staffProfileSchema.safeParse({ ...base, skills: Array(13).fill('x') }).success).toBe(false);
  });
});

describe('FEAT-012 error keys', () => {
  it('every error key raised by the migration has a message', () => {
    const sql = [
      'supabase/migrations/20261125191114_feat012_staff_rosters_leave.sql',
      'supabase/migrations/20261125224041_feat012_review_hardening.sql',
    ]
      .map((f) => readFileSync(f, 'utf8'))
      .join('\n');
    const raised = new Set([...sql.matchAll(/raise exception '([a-z_]+)'/g)].map((m) => m[1]!));
    for (const key of raised) expect(STAFF_ERROR_KEYS, key).toContain(key);
    expect(staffErrorMessage('unknown_key')).toMatch(/Couldn’t save/);
  });
});

describe('FEAT-012 navigation (D12-2)', () => {
  const ids = (codes: PermissionCode[]) =>
    filterNavigation(WORKSPACE_NAVIGATION, new Set(codes)).flatMap((g) => g.items.map((i) => i.id));
  it('anyone who can request leave reaches Rosters & leave (self-service)', () => {
    expect(ids(['leave.request'])).toContain('roster');
    expect(ids(['staff.view'])).toContain('roster');
  });
  it('is hidden without any workforce permission', () => {
    expect(ids(['appointment.create'])).not.toContain('roster');
  });
});

describe('D-16 (b) booking conflict message', () => {
  it('lists the bookings in Karachi time and counts the rest', () => {
    const details = JSON.stringify({
      count: 3,
      bookings: [{ starts_at: '2026-12-09T07:00:00+00:00' }, { starts_at: '2026-12-09T13:30:00+00:00' }],
    });
    expect(bookingConflictMessage(details)).toBe(
      'This would leave 3 upcoming bookings outside this person’s working time (Wed 9 Dec, 12:00; Wed 9 Dec, 18:30 and 1 more). Cancel or rebook them with another team member first.',
    );
  });
  it('uses the singular for one booking', () => {
    const details = JSON.stringify({ count: 1, bookings: [{ starts_at: '2026-12-09T07:00:00+00:00' }] });
    expect(bookingConflictMessage(details)).toBe(
      'This would leave 1 upcoming booking outside this person’s working time (Wed 9 Dec, 12:00). Cancel or rebook it with another team member first.',
    );
  });
  it('falls back to the plain message for missing or malformed detail', () => {
    expect(bookingConflictMessage(null)).toBe(staffErrorMessage('booking_conflict'));
    expect(bookingConflictMessage('{"count":0,"bookings":[{"starts_at":"2026-12-09T07:00:00+00:00"}]}')).toBe(
      staffErrorMessage('booking_conflict'),
    );
    expect(bookingConflictMessage('not json')).toBe(staffErrorMessage('booking_conflict'));
    expect(bookingConflictMessage('{"count":1,"bookings":[{"starts_at":"nope"}]}')).toBe(
      staffErrorMessage('booking_conflict'),
    );
  });
});
