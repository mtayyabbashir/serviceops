import { requestTimestamp } from '@/modules/identity/request-context';
import { CheckoutForm, CancelCheckout } from '@/components/portal/CheckoutForm';
import { checkoutCatalog } from '@/modules/portal/checkout-schema';
import { sendPhoneCode, confirmPhoneCode } from '@/modules/portal/sms-actions';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { PortalForm, BookingAction } from '@/components/portal/PortalForm';
import { completeProfile, portalLogout } from '@/modules/portal/actions';
import { catalogSchema, dashboardSchema, money, localTime } from '@/modules/portal/service';
import { Badge, Card, DataTable, PageHead } from '@/components/ui/primitives';
import { PortalAppShell } from '@/components/portal/PortalAppShell';

export default async function CustomerPortal({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    branch?: string;
    service?: string;
    staff?: string;
    day?: string;
    reschedule?: string;
  }>;
}) {
  const { slug } = await params;
  const requestTime = await requestTimestamp();
  const q = await searchParams;
  const db = await createSupabaseServerClient();
  const { data: business } = await db.rpc('portal_business', { p_slug: slug });
  if (!business?.length) notFound();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) redirect('/portal/' + slug + '/login');
  const assurance = await db.rpc('my_assurance', {});
  if (assurance.error) throw new Error('Unable to verify session');
  if (assurance.data?.[0]?.has_verified_factor && assurance.data[0].aal !== 'aal2')
    redirect('/login/mfa?next=' + encodeURIComponent('/portal/' + slug));
  const d = await db.rpc('portal_dashboard', { p_slug: slug });
  if (d.error) throw new Error('Unable to load portal');
  const parsed = dashboardSchema.safeParse(d.data);
  if (!parsed.success) throw new Error('Invalid portal response');
  const data = parsed.data;
  const logout = (
    <form action={portalLogout.bind(null, slug)}>
      <button className="btn sm" type="submit">
        Sign out
      </button>
    </form>
  );
  if (!data.registered)
    return (
      <PortalAppShell businessName={business[0]!.name} signOut={logout}>
        <PageHead
          eyebrow="Welcome"
          title="Complete your profile"
          subtitle="One last step before you can book."
        />
        <Card title="Your details">
          <p>
            If you already have a customer record, the business must verify your identity before connecting
            your appointment history.
          </p>
          <PortalForm action={completeProfile.bind(null, slug)} label="Register profile">
            <label>
              Full name
              <input className="input" name="name" required maxLength={120} />
            </label>
            <label>
              Pakistan mobile number (+92)
              <input className="input" type="tel" name="phone" placeholder="+923001234567" required />
            </label>
          </PortalForm>
        </Card>
      </PortalAppShell>
    );
  const result = await db.rpc('portal_catalog', { p_slug: slug });
  const catalog = catalogSchema.safeParse(result.data);
  if (result.error || !catalog.success) throw new Error('Unable to load booking catalogue');
  const checkoutResult = await db.rpc('portal_checkout_catalog', { p_slug: slug });
  const checkout = checkoutCatalog.safeParse(checkoutResult.data);
  if (checkoutResult.error || !checkout.success) throw new Error('Unable to load checkout');
  const phoneStatus = await db.rpc('portal_phone_status', { p_slug: slug });
  const pendingTarget = (kind: string, id: string) =>
    checkout.data.requests.some((r) => r.kind === kind && r.target_id === id && r.status === 'pending');
  const reschedule = data.appointments.find((a) => a.id === q.reschedule && a.status === 'confirmed');
  const branch =
    catalog.data.branches.find((b) => b.id === (reschedule?.branch_id ?? q.branch)) ??
    catalog.data.branches[0];
  const services = catalog.data.services.filter((s) => s.branchId === branch?.id);
  const service = services.find((s) => s.id === (reschedule?.service_id ?? q.service)) ?? services[0];
  const staff = catalog.data.staff.filter((s) => s.branchId === branch?.id);
  const provider = staff.find((s) => s.id === (reschedule?.staff_id ?? q.staff)) ?? staff[0];
  const validDay = z.iso.date().safeParse(q.day);
  const slots =
    branch && service && provider && validDay.success
      ? await db.rpc('portal_slots', {
          p_slug: slug,
          p_branch_id: branch.id,
          p_service_id: service.id,
          p_staff_id: provider.id,
          p_day: validDay.data,
        })
      : null;
  const eligibleReschedule =
    !!reschedule &&
    branch?.id === reschedule.branch_id &&
    service?.id === reschedule.service_id &&
    provider?.id === reschedule.staff_id;
  const canChange = (a: (typeof data.appointments)[number]) =>
    a.status === 'confirmed' &&
    Date.parse(a.starts_at) >= requestTime + 86400000 &&
    data.invoices.some((i) => i.appointment_id === a.id && i.status === 'open' && i.paid_paisa === 0);
  const href = '/portal/' + slug;
  return (
    <PortalAppShell businessName={business[0]!.name} customerName={data.profile.name} signOut={logout}>
      <PageHead
        eyebrow="Customer portal"
        title={'Welcome, ' + data.profile.name.split(' ')[0]}
        subtitle="Book a visit, manage your appointments and see your invoices."
      />
      <Card
        title={reschedule ? 'Choose replacement time' : 'Book an appointment'}
        subtitle="Available times are checked again when you confirm. Only online-bookable services without required deposits are shown."
      >
        {branch && service && provider ? (
          <form method="get" className="form-grid">
            {reschedule ? <input type="hidden" name="reschedule" value={reschedule.id} /> : null}
            <label>
              Branch
              <select className="input" name="branch" defaultValue={branch.id}>
                {catalog.data.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Service
              <select className="input" name="service" defaultValue={service.id}>
                {services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {money(s.price)} · {s.duration} min
                  </option>
                ))}
              </select>
            </label>
            <label>
              Provider
              <select className="input" name="staff" defaultValue={provider.id}>
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Date
              <input
                className="input"
                type="date"
                name="day"
                required
                defaultValue={validDay.success ? validDay.data : undefined}
              />
            </label>
            <button className="btn primary" type="submit">
              Find available times
            </button>
          </form>
        ) : (
          <>
            <p>No online services or providers in this branch.</p>
            <form method="get">
              <label>
                Branch
                <select className="input" name="branch" defaultValue={branch?.id}>
                  {catalog.data.branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              <button className="btn" type="submit">
                Select branch
              </button>
            </form>
          </>
        )}
        {slots?.error ? <p role="alert">Unable to check availability. Try again.</p> : null}
        {slots?.data?.length && branch && service && provider && (!reschedule || eligibleReschedule) ? (
          <BookingAction
            key={
              (reschedule?.id ?? 'book') +
              ':' +
              q.day +
              ':' +
              branch.id +
              ':' +
              service.id +
              ':' +
              provider.id
            }
            slug={slug}
            op={reschedule ? 'reschedule' : 'book'}
            label={reschedule ? 'Confirm new appointment' : 'Confirm booking'}
            fixed={
              reschedule
                ? { appointmentId: reschedule.id, version: reschedule.version }
                : { branchId: branch.id, serviceId: service.id, staffId: provider.id }
            }
          >
            <label>
              Available time (branch timezone: {branch.timezone})
              <select name="startsAt" className="input" required>
                {slots.data.map((s) => (
                  <option key={s.starts_at} value={s.starts_at}>
                    {new Date(s.starts_at).toLocaleString('en-GB', { timeZone: branch.timezone })}
                  </option>
                ))}
              </select>
            </label>
            <p>
              {service.name} · {money(service.price)}
            </p>
          </BookingAction>
        ) : slots && !slots.error ? (
          <p>No available matching times.</p>
        ) : null}
        {reschedule ? (
          <p>
            <a href={href}>Return to normal booking</a>
          </p>
        ) : null}
      </Card>
      <div className="section-gap" />
      <Card
        title="My appointments"
        subtitle="Latest 100 appointments. Changes to unpaid bookings are allowed at least 24 hours before the original start."
      >
        <DataTable
          columns={['Service / provider', 'Branch', 'Start (PKT)', 'Status', 'Actions']}
          rowCount={data.appointments.length}
          emptyTitle="No appointments yet"
          emptyDescription="Book your first visit above. Your upcoming and past appointments will appear here."
        >
          {data.appointments.map((a) => (
            <tr key={a.id}>
              <td>
                {a.service_name}
                <p>{a.staff_name}</p>
              </td>
              <td>{a.branch_name}</td>
              <td>{localTime(a.starts_at)}</td>
              <td>
                <Badge status={a.status} />
              </td>
              <td>
                {canChange(a) ? (
                  <>
                    <a className="btn" href={href + '?reschedule=' + a.id}>
                      Reschedule
                    </a>
                    <BookingAction
                      slug={slug}
                      op="cancel"
                      fixed={{ appointmentId: a.id, version: a.version }}
                      label="Cancel booking"
                    />
                  </>
                ) : null}
              </td>
            </tr>
          ))}
        </DataTable>
      </Card>
      <div className="section-gap" />
      <Card
        title="My invoices"
        subtitle="Latest 100 invoices. Payment collection is handled by the business."
      >
        <DataTable
          columns={['Invoice', 'Total', 'Paid', 'Balance', 'Status', 'Payment request']}
          rowCount={data.invoices.length}
          emptyTitle="No invoices yet"
          emptyDescription="Invoices for your appointments will appear here."
        >
          {data.invoices.map((i) => (
            <tr key={i.id}>
              <td>
                {i.id.slice(0, 8)}
                <p>{localTime(i.created_at)}</p>
              </td>
              <td>{money(i.total_paisa)}</td>
              <td>{money(i.paid_paisa)}</td>
              <td>{i.status === 'void' ? '—' : money(i.total_paisa - i.paid_paisa)}</td>
              <td>
                <Badge status={i.status} />
              </td>
              <td>
                {['open', 'partial'].includes(i.status) &&
                i.total_paisa > i.paid_paisa &&
                !pendingTarget('invoice', i.id) ? (
                  <details>
                    <summary>Submit payment receipt</summary>
                    <CheckoutForm
                      slug={slug}
                      target={{
                        kind: 'invoice',
                        targetId: i.id,
                        version: i.version,
                        amountPaisa: i.total_paisa - i.paid_paisa,
                      }}
                      branches={catalog.data.branches.filter((b) => b.id === i.branch_id)}
                    />
                  </details>
                ) : null}
              </td>
            </tr>
          ))}
        </DataTable>
      </Card>
      {data.packages.length ? (
        <>
          <div className="section-gap" />
          <Card
            title="My packages and memberships"
            subtitle="Latest 100 purchases, if the package module is available."
          >
            <DataTable columns={['Plan', 'Remaining', 'Expiry', 'Status']} rowCount={data.packages.length}>
              {data.packages.map((p) => (
                <tr key={p.id}>
                  <td>{p.plan_name}</td>
                  <td>
                    {p.sessions_remaining} / {p.sessions_total}
                  </td>
                  <td>{p.expires_on}</td>
                  <td>
                    <Badge status={p.status} />
                  </td>
                </tr>
              ))}
            </DataTable>
          </Card>
        </>
      ) : null}
      {checkout.data.plans.length ? (
        <>
          <div className="section-gap" />
          <Card
            title="Purchase packages and memberships"
            subtitle="Request a purchase after arranging payment with the business. Packages activate only after staff independently verify funds."
          >
            <DataTable
              columns={['Plan', 'Sessions', 'Validity', 'Price', 'Action']}
              rowCount={checkout.data.plans.length}
            >
              {checkout.data.plans.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>{p.sessions}</td>
                  <td>{p.validity_days} days</td>
                  <td>{money(p.price_paisa)}</td>
                  <td>
                    {!pendingTarget('package', p.id) && catalog.data.branches.length ? (
                      <details>
                        <summary>Request purchase</summary>
                        <CheckoutForm
                          slug={slug}
                          target={{
                            kind: 'package',
                            targetId: p.id,
                            version: p.version,
                            amountPaisa: p.price_paisa,
                          }}
                          branches={catalog.data.branches}
                        />
                      </details>
                    ) : (
                      <p>Pending request or no available branch</p>
                    )}
                  </td>
                </tr>
              ))}
            </DataTable>
          </Card>
        </>
      ) : null}
      {checkout.data.requests.length ? (
        <>
          <div className="section-gap" />
          <Card
            title="My payment requests"
            subtitle="Submitting a receipt does not charge your account or mark the invoice paid."
          >
            <DataTable
              columns={['Type', 'Amount', 'Method', 'Status', 'Action']}
              rowCount={checkout.data.requests.length}
            >
              {checkout.data.requests.map((r) => (
                <tr key={r.id}>
                  <td>{r.kind}</td>
                  <td>{money(r.amount_paisa)}</td>
                  <td>{r.method}</td>
                  <td>
                    <Badge status={r.status} />
                  </td>
                  <td>{r.status === 'pending' ? <CancelCheckout slug={slug} id={r.id} /> : null}</td>
                </tr>
              ))}
            </DataTable>
          </Card>
        </>
      ) : null}
      {process.env.PORTAL_SMS_ENABLED === 'true' && !phoneStatus.data ? (
        <>
          <div className="section-gap" />
          <Card title="Verify your mobile number">
            <p>
              {phoneStatus.error
                ? 'Status unavailable'
                : phoneStatus.data
                  ? 'Verified mobile number'
                  : 'Mobile number not verified'}
            </p>
            {!phoneStatus.data && process.env.PORTAL_SMS_ENABLED === 'true' ? (
              <>
                <PortalForm action={sendPhoneCode.bind(null, slug)} label="Send SMS code">
                  <p>Code will be sent to {data.profile.phone}.</p>
                </PortalForm>
                <PortalForm action={confirmPhoneCode.bind(null, slug)} label="Verify mobile">
                  <label>
                    SMS code
                    <input
                      name="code"
                      className="input"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      required
                    />
                  </label>
                </PortalForm>
              </>
            ) : null}
          </Card>
        </>
      ) : null}
      <div className="section-gap" />
      <Card title="My profile">
        <p className="subtle">
          {data.profile.email} · {data.profile.phone}
          {phoneStatus.data ? ' (verified)' : ''}
        </p>
        <BookingAction slug={slug} op="profile" label="Update name">
          <label>
            Full name
            <input name="name" className="input" defaultValue={data.profile.name} required maxLength={120} />
          </label>
        </BookingAction>
        <p className="subtle small">
          To change your email or phone number, contact {business[0]!.name}. ·{' '}
          <a className="auth-link" href={'/portal/' + slug + '/forgot-password'}>
            Reset password
          </a>
        </p>
      </Card>
    </PortalAppShell>
  );
}
