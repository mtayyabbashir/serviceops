'use client';
import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { CustomerPicker } from '@/components/customers/CustomerPicker';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { Badge, Button, Card, DataTable, EmptyState, PageHead, Stat } from '@/components/ui/primitives';
import { bookAppointment, updateAppointmentStatus } from '@/modules/bookings/actions';
import type { BookingData, BookingRow } from '@/modules/bookings/repository';
import { zonedTimeToInstant, timeToMinutes } from '@/modules/staff/availability';

type Mode = 'appointments' | 'quick' | 'frontdesk' | 'calendar';
const transitions: Record<
  string,
  { label: string; status: 'checked_in' | 'in_service' | 'completed' | 'cancelled' | 'no_show' }[]
> = {
  confirmed: [
    { label: 'Check in', status: 'checked_in' },
    { label: 'No-show', status: 'no_show' },
    { label: 'Cancel', status: 'cancelled' },
  ],
  checked_in: [
    { label: 'Start service', status: 'in_service' },
    { label: 'No-show', status: 'no_show' },
    { label: 'Cancel', status: 'cancelled' },
  ],
  in_service: [{ label: 'Complete', status: 'completed' }],
};
function money(paisa: number) {
  return 'Rs ' + Math.round(paisa / 100).toLocaleString('en-PK');
}
function display(iso: string) {
  return new Intl.DateTimeFormat('en-PK', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Karachi',
  }).format(new Date(iso));
}
function currentLocal() {
  const dt = new Date(Date.now() + 60 * 60 * 1000);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(dt);
  const p = (k: string) => parts.find((x) => x.type === k)?.value ?? '';
  return `${p('year')}-${p('month')}-${p('day')}T${p('hour')}:${p('minute')}`;
}
export function BookingWorkspace({ tenant, data, mode }: { tenant: string; data: BookingData; mode: Mode }) {
  const router = useRouter(),
    toast = useToast();
  const [open, setOpen] = useState(mode === 'quick');
  const [branchId, setBranch] = useState(data.branches[0]?.id ?? '');
  const [serviceId, setService] = useState('');
  const [staffId, setStaff] = useState('');
  const [customerId, setCustomer] = useState('');
  const [customerReset, setCustomerReset] = useState(0);
  const [dateTime, setDateTime] = useState('');
  const [source, setSource] = useState<'reception' | 'walk_in' | 'mobile'>(
    mode === 'quick' ? 'mobile' : 'reception',
  );
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  const [statusFilter, setStatusFilter] = useState('all');
  const branch = data.branches.find((b) => b.id === branchId);
  const services = useMemo(
    () => data.services.filter((s) => s.branchIds?.includes(branchId)),
    [data.services, branchId],
  );
  const staff = useMemo(
    () => data.staff.filter((s) => s.branchIds.includes(branchId)),
    [data.staff, branchId],
  );
  const selectedService = services.find((s) => s.id === serviceId);
  const list = data.appointments.filter((a) => statusFilter === 'all' || a.status === statusFilter);
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    if (!customerId) {
      setError('Choose an existing customer or add one above.');
      return;
    }
    if (!branch || !serviceId || !staffId || !dateTime) {
      setError('Select a branch, service, provider, date and time.');
      return;
    }
    let at: string;
    try {
      const [date, time] = dateTime.split('T');
      at = zonedTimeToInstant(date!, timeToMinutes(time!), branch.timeZone).toISOString();
    } catch {
      setError('Enter a valid date and time.');
      return;
    }
    start(async () => {
      const result = await bookAppointment({
        tenant,
        branchId,
        customerId,
        serviceId,
        staffId,
        startsAt: at,
        source,
        notes,
      });
      if (!result.ok) {
        setError(result.error);
        toast(result.error, true);
        return;
      }
      toast('Booking confirmed and saved');
      setOpen(mode === 'quick');
      setCustomer('');
      setCustomerReset((n) => n + 1);
      setService('');
      setStaff('');
      setNotes('');
      setDateTime('');
      router.refresh();
    });
  }
  function changeStatus(
    a: BookingRow,
    status: 'checked_in' | 'in_service' | 'completed' | 'cancelled' | 'no_show',
  ) {
    start(async () => {
      const result = await updateAppointmentStatus({ tenant, id: a.id, status, version: a.version });
      if (!result.ok) {
        toast(result.error, true);
        return;
      }
      toast('Appointment updated');
      router.refresh();
    });
  }
  const form = (
    <form onSubmit={submit} className="booking-live-form" aria-label="Create appointment">
      {error ? (
        <div className="form-alert" role="alert" style={{ color: 'var(--red)', marginBottom: 16 }}>
          {error}
        </div>
      ) : null}
      <CustomerPicker
        key={customerReset}
        tenant={tenant}
        canCreate={data.canCreateCustomer}
        onSelect={(c) => setCustomer(c.id)}
      />
      <div className="section-gap" />
      <div className="booking-section-title" style={{ fontWeight: 700, marginBottom: 12 }}>
        Booking details
      </div>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="booking-branch">Branch</label>
          <select
            id="booking-branch"
            className="input"
            value={branchId}
            required
            onChange={(e) => {
              setBranch(e.target.value);
              setService('');
              setStaff('');
            }}
          >
            {data.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="booking-service">Service</label>
          <select
            id="booking-service"
            className="input"
            value={serviceId}
            required
            onChange={(e) => setService(e.target.value)}
          >
            <option value="">Choose a service</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.durationMinutes} min · {money(s.pricePaisa ?? 0)})
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="booking-staff">Service provider</label>
          <select
            id="booking-staff"
            className="input"
            required
            value={staffId}
            onChange={(e) => setStaff(e.target.value)}
          >
            <option value="">Choose a provider</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="booking-time">Date and start time</label>
          <input
            id="booking-time"
            className="input"
            type="datetime-local"
            required
            value={dateTime}
            min={currentLocal().slice(0, 10) + 'T00:00'}
            onChange={(e) => setDateTime(e.target.value)}
          />
        </div>
        {mode !== 'quick' ? (
          <div className="field">
            <label htmlFor="booking-source">Booking channel</label>
            <select
              id="booking-source"
              className="input"
              value={source}
              onChange={(e) => setSource(e.target.value as 'walk_in' | 'reception' | 'mobile')}
            >
              <option value="reception">Reception / phone</option>
              <option value="walk_in">Walk-in</option>
              <option value="mobile">Mobile agent</option>
            </select>
          </div>
        ) : null}
        <div className="field">
          <label htmlFor="booking-notes">Internal booking note (optional)</label>
          <input
            id="booking-notes"
            className="input"
            maxLength={500}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Administrative note only"
          />
        </div>
      </div>
      <div className="info-box" style={{ marginTop: 16 }}>
        <strong>Slot validated when saved.</strong> The server checks shift hours, approved leave, provider
        overlaps, required room/equipment capacity and medical daily limits atomically.
        {selectedService ? ' Selected service: ' + selectedService.durationMinutes + ' minutes.' : ''}
      </div>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 18 }}>
        {mode !== 'quick' ? (
          <Button variant="" onClick={() => setOpen(false)}>
            Cancel
          </Button>
        ) : null}
        <Button type="submit" icon="check" disabled={pending || !data.branches.length}>
          {pending ? 'Checking availability…' : 'Confirm appointment'}
        </Button>
      </div>
    </form>
  );
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const todayCount = data.appointments.filter((a) => a.startsAt.slice(0, 10) === today).length;
  return (
    <>
      <PageHead
        eyebrow={
          mode === 'quick'
            ? 'MOBILE BOOKING'
            : mode === 'frontdesk'
              ? 'LIVE OPERATIONS'
              : 'APPOINTMENT MANAGEMENT'
        }
        title={
          mode === 'quick'
            ? 'Quick booking'
            : mode === 'frontdesk'
              ? 'Front desk'
              : mode === 'calendar'
                ? 'Appointment calendar'
                : 'Appointments'
        }
        subtitle={
          mode === 'quick'
            ? 'Find a customer, select staff and book a slot without leaving this screen.'
            : mode === 'frontdesk'
              ? 'Check customers in, start and complete appointments.'
              : 'Live booking data with server-enforced staff, resource and roster availability.'
        }
        actions={
          data.canCreate && mode !== 'quick' ? (
            <Button icon="plus" onClick={() => setOpen(true)}>
              New booking
            </Button>
          ) : undefined
        }
      />
      {mode === 'quick' ? (
        <Card title="New appointment" subtitle="Mobile booking agent workspace">
          {form}
        </Card>
      ) : (
        <>
          <div className="grid three">
            <Stat label="Listed appointments" value={data.appointments.length} icon="calendar" />
            <Stat label="Today" value={todayCount} icon="clock" theme="blue" />
            <Stat
              label="To check in"
              value={data.appointments.filter((a) => a.status === 'confirmed').length}
              icon="users"
              theme="gold"
            />
          </div>
          <div className="section-gap" />
          <Card
            title={mode === 'frontdesk' ? 'Live appointment board' : 'Appointment directory'}
            subtitle="Real, tenant-isolated bookings from Supabase"
            extra={
              <select
                className="input"
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">All statuses</option>
                {['confirmed', 'checked_in', 'in_service', 'completed', 'no_show', 'cancelled'].map((x) => (
                  <option key={x} value={x}>
                    {x.replace('_', ' ')}
                  </option>
                ))}
              </select>
            }
          >
            {data.canView ? (
              <DataTable
                columns={['Customer', 'Service / provider', 'Date and time', 'Status', 'Total', 'Actions']}
                rowCount={list.length}
              >
                {list.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <strong>{a.customer}</strong>
                      <br />
                      <small className="subtle">{a.branch}</small>
                    </td>
                    <td>
                      {a.service}
                      <br />
                      <small className="subtle">{a.staff}</small>
                    </td>
                    <td>{display(a.startsAt)}</td>
                    <td>
                      <Badge status={a.status} />
                    </td>
                    <td>{money(a.pricePaisa)}</td>
                    <td>
                      {data.canChangeStatus && (transitions[a.status]?.length ?? 0) > 0 ? (
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                          {transitions[a.status]?.map((action) => (
                            <Button
                              key={action.status}
                              size="xs"
                              variant={
                                action.status === 'cancelled' || action.status === 'no_show' ? '' : 'soft'
                              }
                              disabled={pending}
                              onClick={() => changeStatus(a, action.status)}
                            >
                              {action.label}
                            </Button>
                          ))}
                        </div>
                      ) : (
                        <small className="subtle">View only</small>
                      )}
                    </td>
                  </tr>
                ))}
              </DataTable>
            ) : (
              <EmptyState
                title="Booking-only access"
                description="You can create appointments in Quick booking, but your role cannot browse customer visit histories."
              />
            )}
          </Card>
          <Modal
            open={open}
            title="New booking"
            size="wide"
            subtitle="Search customers by phone and book in one place"
            onClose={() => setOpen(false)}
          >
            {form}
          </Modal>
        </>
      )}
    </>
  );
}
