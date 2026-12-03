'use client';

import { useRef, useState, useTransition } from 'react';
import { saveSchedule } from '@/modules/analytics/schedule-actions';
import type { Database } from '@/lib/supabase/database.types';

type Schedule = Database['public']['Tables']['report_schedules']['Row'];
type Branch = { id: string; name: string };

export function ScheduleForm({
  tenant,
  branches,
  schedule,
  op = 'create',
}: {
  tenant: string;
  branches: Branch[];
  schedule?: Schedule;
  op?: 'create' | 'edit' | 'pause' | 'resume';
}) {
  const [frequency, setFrequency] = useState(schedule?.frequency ?? 'daily');
  const [pending, start] = useTransition();
  const [message, setMessage] = useState('');
  const retry = useRef<{ key: string; serialized: string } | null>(null);
  const hasFields = op === 'create' || op === 'edit';
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const field = (name: string) => String(data.get(name) ?? '');
        const payload = {
          op,
          ...(schedule ? { scheduleId: schedule.id, version: schedule.version } : {}),
          ...(hasFields
            ? {
                branchId: field('branchId'),
                frequency,
                localTime: field('localTime'),
                timeZone: field('timeZone'),
                ...(frequency === 'weekly' ? { dayOfWeek: Number(field('dayOfWeek')) } : {}),
                ...(frequency === 'monthly' ? { dayOfMonth: Number(field('dayOfMonth')) } : {}),
              }
            : {}),
        };
        const serialized = JSON.stringify(payload);
        const key = retry.current?.serialized === serialized ? retry.current.key : crypto.randomUUID();
        retry.current = { key, serialized };
        start(async () => {
          try {
            const result = await saveSchedule({ tenant, key, payload });
            setMessage(result.ok ? 'Schedule saved.' : (result.error ?? 'Unable to save.'));
            if (result.ok) retry.current = null;
          } catch {
            setMessage('Request interrupted. Retry with the same settings.');
          }
        });
      }}
    >
      <fieldset disabled={pending}>
        {hasFields ? (
          <div className="form-grid">
            <label>
              Branch
              <select name="branchId" className="input" defaultValue={schedule?.branch_id ?? ''}>
                <option value="">All authorized branches</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Frequency
              <select
                name="frequency"
                className="input"
                value={frequency}
                onChange={(e) => setFrequency(e.target.value)}
              >
                <option value="daily">Daily — previous day</option>
                <option value="weekly">Weekly — preceding seven days</option>
                <option value="monthly">Monthly — previous calendar month</option>
              </select>
            </label>
            <label>
              Delivery time
              <input
                name="localTime"
                type="time"
                className="input"
                required
                step="60"
                defaultValue={schedule?.local_time.slice(0, 5) ?? '09:00'}
              />
            </label>
            <label>
              Timezone (IANA)
              <input
                name="timeZone"
                className="input"
                required
                maxLength={100}
                defaultValue={schedule?.time_zone ?? 'Asia/Karachi'}
                list="report-timezones"
              />
            </label>
            <datalist id="report-timezones">
              {[
                'Asia/Karachi',
                'Asia/Dubai',
                'Asia/Riyadh',
                'Europe/London',
                'America/New_York',
                'America/Los_Angeles',
                'UTC',
              ].map((z) => (
                <option key={z} value={z} />
              ))}
            </datalist>
            {frequency === 'weekly' ? (
              <label>
                Weekday
                <select name="dayOfWeek" className="input" defaultValue={schedule?.day_of_week ?? 1}>
                  {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map(
                    (d, i) => (
                      <option key={d} value={i + 1}>
                        {d}
                      </option>
                    ),
                  )}
                </select>
              </label>
            ) : null}
            {frequency === 'monthly' ? (
              <label>
                Day of month (1–28)
                <input
                  className="input"
                  name="dayOfMonth"
                  type="number"
                  min="1"
                  max="28"
                  required
                  defaultValue={schedule?.day_of_month ?? 1}
                />
              </label>
            ) : null}
          </div>
        ) : null}
        <button className="btn primary" type="submit">
          {pending
            ? 'Saving…'
            : { create: 'Create schedule', edit: 'Save changes', pause: 'Pause', resume: 'Resume' }[op]}
        </button>
      </fieldset>
      <p role="status">{message}</p>
    </form>
  );
}
