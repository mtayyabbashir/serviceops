'use client';
import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { CustomerPicker } from '@/components/customers/CustomerPicker';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { Badge, Button, Card, DataTable, EmptyState, PageHead, Stat } from '@/components/ui/primitives';
import { bookAppointment, updateAppointmentStatus } from '@/modules/bookings/actions';
import { recordAppointmentPayment } from '@/modules/payments/actions';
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
  const [paying, setPaying] = useState<BookingRow | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<
    'cash' | 'bank_transfer' | 'card' | 'jazzcash' | 'easypaisa' | 'other'
  >('cash');
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentKey, setPaymentKey] = useState('');
  const [paymentError, setPaymentError] = useState('');
  function openPayment(a: BookingRow) {
    setPaying(a);
    setPaymentError('');
    setPaymentAmount((a.balancePaisa / 100).toFixed(2));
    setPaymentReference('');
    setPaymentMethod('cash');
    setPaymentKey(crypto.randomUUID());
  }
  function submitPayment(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!paying || pending) return;
    setPaymentError('');
    start(async () => {
      const result = await recordAppointmentPayment({
        tenant,
        appointmentId: paying.id,
        amount: paymentAmount,
        method: paymentMethod,
        reference: paymentReference,
        idempotencyKey: paymentKey,
      });
      if (!result.ok) {
        setPaymentError(result.error);
        toast(result.error, true);
        return;
      }
      toast('Payment recorded and invoice balance updated');
      setPaying(null);
      router.refresh();
    });
  }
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
          <label htmlFor="booking-staff">{data.terminology?.provider ?? 'Service provider'}</label>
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
            title={
              mode === 'frontdesk'
                ? 'Live appointment board'
                : (data.terminology?.visit ?? 'Appointment') + ' directory'
            }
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
                columns={[
                  data.terminology?.customer ?? 'Customer',
                  'Service / provider',
                  'Date and time',
                  'Status',
                  'Total / due',
                  'Actions',
                ]}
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
                    <td>
                      {money(a.pricePaisa)}
                      {data.canRecordPayment ? (
                        <>
                          <br />
                          <small className="subtle">
                            Paid {money(a.paidPaisa)} · Due {money(a.balancePaisa)}
                          </small>
                        </>
                      ) : null}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                        {data.canChangeStatus && data.checklistsEnabled ? (
                          <a
                            className="btn soft xs"
                            href={'/app/' + tenant + '/appointment-checklist?appointment=' + a.id}
                          >
                            Preparation checklist
                          </a>
                        ) : null}
                        {data.canChangeStatus
                          ? transitions[a.status]?.map((action) => (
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
                            ))
                          : null}
                        {data.canRecordPayment &&
                        a.balancePaisa > 0 &&
                        !['cancelled', 'no_show'].includes(a.status) ? (
                          <Button size="xs" variant="soft" onClick={() => openPayment(a)}>
                            Record payment
                          </Button>
                        ) : null}
                        {!data.canChangeStatus && !data.canRecordPayment ? (
                          <small className="subtle">View only</small>
                        ) : null}
                      </div>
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
          <Modal
            open={paying !== null}
            title="Record payment"
            size="narrow"
            subtitle="Payment is recorded against the appointment invoice"
            onClose={() => setPaying(null)}
          >
            {paying ? (
              <form onSubmit={submitPayment} aria-label="Record front-desk payment">
                <p>
                  <strong>{paying.customer}</strong> · {paying.service}
                </p>
                <div className="grid two" style={{ margin: '16px 0' }}>
                  <div className="card" style={{ padding: 12 }}>
                    <small>Invoice total</small>
                    <strong>{money(paying.pricePaisa)}</strong>
                  </div>
                  <div className="card" style={{ padding: 12 }}>
                    <small>Outstanding</small>
                    <strong>{money(paying.balancePaisa)}</strong>
                  </div>
                </div>
                {paymentError ? (
                  <p role="alert" style={{ color: '#a62828' }}>
                    {paymentError}
                  </p>
                ) : null}
                <div className="form-grid">
                  <div className="field">
                    <label htmlFor="payment-amount">Amount (PKR)</label>
                    <input
                      id="payment-amount"
                      className="input"
                      inputMode="decimal"
                      required
                      value={paymentAmount}
                      onChange={(e) => setPaymentAmount(e.target.value)}
                      placeholder="1500.00"
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="payment-method">Payment method</label>
                    <select
                      id="payment-method"
                      className="input"
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                    >
                      <option value="cash">Cash</option>
                      <option value="card">Card (already collected)</option>
                      <option value="bank_transfer">Bank transfer</option>
                      <option value="jazzcash">JazzCash</option>
                      <option value="easypaisa">Easypaisa</option>
                      <option value="other">Other</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="payment-reference">Reference (optional)</label>
                    <input
                      id="payment-reference"
                      className="input"
                      maxLength={120}
                      value={paymentReference}
                      onChange={(e) => setPaymentReference(e.target.value)}
                    />
                  </div>
                </div>
                <div className="info-box" style={{ margin: '14px 0' }}>
                  Record a payment already collected. This does not charge a card or transfer money.
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  <Button variant="" onClick={() => setPaying(null)}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={pending}>
                    {pending ? 'Recording…' : 'Record payment'}
                  </Button>
                </div>
              </form>
            ) : null}
          </Modal>
        </>
      )}
    </>
  );
}
