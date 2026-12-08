'use client';
import { useEffect, useMemo, useState } from 'react';
import { loadAvailability, type AvailabilityResult } from '@/modules/bookings/actions';
import { localDateOf } from '@/modules/staff/availability';

/** HH:mm of an instant in a time zone. */
function clock(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));
}

/**
 * Free start times of the chosen service, per provider, on one day at the branch (KI-07). Picking a time
 * fills the provider and the date and time of the booking form. Advisory only: the booking is re-checked
 * when it is saved.
 */
export function FreeTimes({
  tenant,
  branchId,
  serviceId,
  staff,
  timeZone,
  today,
  initialDay,
  selected,
  onPick,
}: {
  tenant: string;
  branchId: string;
  serviceId: string;
  staff: { id: string; name: string }[];
  timeZone: string;
  today: string;
  initialDay?: string;
  selected: { staffId: string; dateTime: string };
  onPick: (staffId: string, localDateTime: string) => void;
}) {
  const [day, setDay] = useState(initialDay && initialDay >= today ? initialDay : today);
  const key = `${branchId}|${serviceId}|${day}`;
  const [result, setResult] = useState<{ key: string; value: AvailabilityResult } | null>(null);

  useEffect(() => {
    let live = true;
    loadAvailability({ tenant, branchId, serviceId, day })
      .catch((): AvailabilityResult => ({ ok: false, error: 'Unable to check availability. Try again.' }))
      .then((value) => {
        if (live) setResult({ key, value });
      });
    return () => {
      live = false;
    };
  }, [tenant, branchId, serviceId, day, key]);

  const loading = result?.key !== key;
  const groups = useMemo(() => {
    if (!result || result.key !== key || !result.value.ok) return [];
    const slots = result.value.slots;
    return staff
      .map((s) => ({ ...s, times: slots.filter((x) => x.staffId === s.id).map((x) => x.startsAt) }))
      .filter((g) => g.times.length > 0);
  }, [result, key, staff]);

  return (
    <section aria-label="Free times" style={{ marginTop: 16 }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
        <div className="booking-section-title" style={{ fontWeight: 700 }}>
          Free times
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label htmlFor="free-times-day">Day</label>
          <input
            id="free-times-day"
            className="input"
            type="date"
            min={today}
            value={day}
            onChange={(e) => e.target.value && setDay(e.target.value)}
          />
        </div>
      </div>
      <div aria-live="polite" style={{ marginTop: 10 }}>
        {loading ? (
          <p className="muted">Checking availability…</p>
        ) : result && !result.value.ok ? (
          <p role="alert" style={{ color: 'var(--red)' }}>
            {result.value.error}
          </p>
        ) : groups.length === 0 ? (
          <p className="muted">No free times on this day. Try another day.</p>
        ) : (
          groups.map((g) => (
            <div key={g.id} style={{ marginBottom: 10 }}>
              <div style={{ fontWeight: 650, marginBottom: 6 }}>{g.name}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} role="group" aria-label={g.name}>
                {g.times.map((iso) => {
                  const local = `${localDateOf(new Date(iso), timeZone)}T${clock(iso, timeZone)}`;
                  const isSelected = selected.staffId === g.id && selected.dateTime === local;
                  return (
                    <button
                      key={iso}
                      type="button"
                      className={isSelected ? 'btn primary xs' : 'btn xs'}
                      style={{ flex: '0 0 auto' }}
                      aria-pressed={isSelected}
                      aria-label={`${g.name} at ${clock(iso, timeZone)}`}
                      onClick={() => onPick(g.id, local)}
                    >
                      {clock(iso, timeZone)}
                    </button>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
