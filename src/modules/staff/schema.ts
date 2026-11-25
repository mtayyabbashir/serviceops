import { z } from 'zod';

/** Input validation for the FEAT-012 Server Actions. The database functions re-check everything. */

const slug = z.string().regex(/^[a-z0-9-]{2,63}$/);
const uuid = z.uuid();
export const localTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 09:00.');
export const localDate = z.iso.date('Use a date like 2026-12-01.');

export const LEAVE_TYPES = ['annual', 'sick', 'personal', 'unpaid', 'other'] as const;
export const LEAVE_TYPE_LABEL: Record<(typeof LEAVE_TYPES)[number], string> = {
  annual: 'Annual leave',
  sick: 'Sick leave',
  personal: 'Personal leave',
  unpaid: 'Unpaid leave',
  other: 'Other',
};

export const WEEKDAYS = [
  [1, 'Monday', 'Mon'],
  [2, 'Tuesday', 'Tue'],
  [3, 'Wednesday', 'Wed'],
  [4, 'Thursday', 'Thu'],
  [5, 'Friday', 'Fri'],
  [6, 'Saturday', 'Sat'],
  [7, 'Sunday', 'Sun'],
] as const;

export const STAFF_COLOURS = ['#12877f', '#4a83bd', '#8b72b9', '#dc8b3c', '#cf5656', '#198663'] as const;

export const staffProfileSchema = z.object({
  tenant: slug,
  staffId: uuid.nullable(),
  version: z.number().int().positive().nullable(),
  displayName: z
    .string()
    .trim()
    .min(2, 'Name must contain at least 2 characters.')
    .max(80, 'Name is too long.'),
  title: z.string().trim().max(80, 'Title is too long.'),
  colour: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^#[0-9a-f]{6}$/, 'Choose a colour.'),
  skills: z
    .array(z.string().trim().max(40, 'Each skill can have at most 40 characters.'))
    .max(12, 'Use at most 12 skills.'),
  bookable: z.boolean(),
  status: z.enum(['active', 'inactive']),
  membershipId: uuid.nullable(),
  branchIds: z.array(uuid).min(1, 'Select at least one branch.').max(20),
});

const shiftShape = {
  startsAt: localTime,
  endsAt: localTime,
  breakStartsAt: localTime.or(z.literal('')),
  breakEndsAt: localTime.or(z.literal('')),
};

/** Shift times are zero-padded HH:MM, so string comparison is chronological. */
function checkShift(v: { startsAt: string; endsAt: string; breakStartsAt: string; breakEndsAt: string }) {
  if (v.endsAt <= v.startsAt) return 'The shift must end after it starts.';
  if (Boolean(v.breakStartsAt) !== Boolean(v.breakEndsAt)) return 'Enter both break times, or neither.';
  if (
    v.breakStartsAt &&
    !(v.breakStartsAt >= v.startsAt && v.breakEndsAt > v.breakStartsAt && v.breakEndsAt <= v.endsAt)
  )
    return 'The break must be inside the shift.';
  return null;
}

export const weekDaySchema = z
  .object({ weekday: z.number().int().min(1).max(7), ...shiftShape })
  .superRefine((v, ctx) => {
    const problem = checkShift(v);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  });

export const staffWeekSchema = z.object({
  tenant: slug,
  staffId: uuid,
  branchId: uuid,
  days: z.array(weekDaySchema).max(21),
});

export const rosterExceptionSchema = z
  .object({
    tenant: slug,
    staffId: uuid,
    exceptionId: uuid.nullable(),
    version: z.number().int().positive().nullable(),
    onDate: localDate,
    kind: z.enum(['shift', 'day_off']),
    branchId: uuid.nullable(),
    ...shiftShape,
    startsAt: localTime.or(z.literal('')),
    endsAt: localTime.or(z.literal('')),
    note: z.string().trim().max(200, 'Note is too long (200 characters at most).'),
  })
  .superRefine((v, ctx) => {
    if (v.kind !== 'shift') return;
    if (!v.branchId) ctx.addIssue({ code: 'custom', message: 'Choose the branch for this shift.' });
    if (!v.startsAt || !v.endsAt)
      return ctx.addIssue({ code: 'custom', message: 'Enter the shift start and end.' });
    const problem = checkShift(v);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  });

export const deleteExceptionSchema = z.object({
  tenant: slug,
  exceptionId: uuid,
  version: z.number().int().positive(),
});

export const leaveRequestSchema = z
  .object({
    tenant: slug,
    staffId: uuid,
    leaveType: z.enum(LEAVE_TYPES),
    startsOn: localDate,
    endsOn: localDate,
    reason: z
      .string()
      .trim()
      .min(2, 'Enter a reason.')
      .max(300, 'Reason is too long (300 characters at most).'),
  })
  .refine((v) => v.endsOn >= v.startsOn, { message: 'Leave end can’t be before the start.' });

export const leaveDecisionSchema = z.object({
  tenant: slug,
  leaveId: uuid,
  version: z.number().int().positive(),
  decision: z.enum(['approved', 'rejected']),
  note: z.string().trim().max(300, 'Note is too long (300 characters at most).'),
});

export const leaveCancelSchema = z.object({
  tenant: slug,
  leaveId: uuid,
  version: z.number().int().positive(),
});
