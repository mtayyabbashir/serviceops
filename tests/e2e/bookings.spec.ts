import { expect, test } from '@playwright/test';
import { queryLocal } from './db';
import { PERSONA, signIn } from './helpers';

/**
 * FEAT-014 review hardening: a receptionist moves a booking to another provider and time (it keeps its
 * id, invoice and history), tomorrow's bookings offer no check-in, and a no-show asks for confirmation
 * and can be restored the same day. Each run seeds its own service, providers and customer at DHA Phase 5.
 */
const TENANT = '11111111-1111-4111-8111-111111111111';
const BRANCH = '11111111-0000-4000-8000-0000000000b1';

async function seedFixture(label: string, hours: [string, string] = ['09:00', '20:00']) {
  const stamp = `${label}${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
  const [cat] = await queryLocal<{ id: string }>(
    `insert into public.service_categories (tenant_id, name) values ($1, $2) returning id`,
    [TENANT, `E2E bookings ${stamp}`],
  );
  const [svc] = await queryLocal<{ id: string }>(
    `insert into public.services (tenant_id, category_id, name, duration_minutes, price_paisa)
     values ($1, $2, $3, 30, 150000) returning id`,
    [TENANT, cat!.id, `Scaling ${stamp}`],
  );
  await queryLocal(
    `insert into public.service_branches (tenant_id, service_id, branch_id) values ($1, $2, $3)`,
    [TENANT, svc!.id, BRANCH],
  );
  const staff = await queryLocal<{ id: string; display_name: string }>(
    `insert into public.staff_profiles (tenant_id, display_name)
     values ($1, $2), ($1, $3) returning id, display_name`,
    [TENANT, `Dr First ${stamp}`, `Dr Second ${stamp}`],
  );
  for (const s of staff) {
    await queryLocal(
      `insert into public.staff_branches (tenant_id, staff_id, branch_id) values ($1, $2, $3)`,
      [TENANT, s.id, BRANCH],
    );
    await queryLocal(
      `insert into public.staff_working_hours (tenant_id, staff_id, branch_id, weekday, starts_at, ends_at)
       select $1, $2, $3, d, $4::time, $5::time from generate_series(1, 7) d`,
      [TENANT, s.id, BRANCH, hours[0], hours[1]],
    );
  }
  const phone = `+92300${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
  const [customer] = await queryLocal<{ id: string }>(
    `insert into public.customers (tenant_id, full_name, phone_e164) values ($1, $2, $3) returning id`,
    [TENANT, `Booking Customer ${stamp}`, phone],
  );
  const first = staff.find((s) => s.display_name.startsWith('Dr First'))!;
  const second = staff.find((s) => s.display_name.startsWith('Dr Second'))!;
  return {
    stamp,
    serviceId: svc!.id,
    first,
    second,
    customerId: customer!.id,
    customer: `Booking Customer ${stamp}`,
    // Searches use the full number: name search ignores digits, and the stamp contains some.
    phoneLocal: `0${phone.slice(3)}`,
  };
}

/** Inserts a confirmed booking at a Karachi local time (`days` from today), with its invoice trigger. */
async function seedBooking(f: Awaited<ReturnType<typeof seedFixture>>, staffId: string, at: string) {
  const [row] = await queryLocal<{ id: string }>(
    `insert into public.appointments (tenant_id, branch_id, customer_id, service_id, staff_id,
        starts_at, ends_at, occupied_from, occupied_until, price_paisa)
     select $1, $2, $3, $4, $5, t, t + interval '30 minutes', t, t + interval '30 minutes', 150000
       from (select ${at} as t) x returning id`,
    [TENANT, BRANCH, f.customerId, f.serviceId, staffId],
  );
  return row!.id;
}

const tomorrowAt = (time: string) =>
  `((((now() at time zone 'Asia/Karachi')::date + 1) + time '${time}') at time zone 'Asia/Karachi')`;

test('a receptionist moves a booking to another provider and time', async ({ page }, info) => {
  test.setTimeout(60_000);
  const f = await seedFixture(info.project.name.replace(/[^a-z0-9]/gi, ''));
  const id = await seedBooking(f, f.first.id, tomorrowAt('11:00'));
  const [{ day }] = (await queryLocal<{ day: string }>(
    `select to_char((now() at time zone 'Asia/Karachi')::date + 1, 'YYYY-MM-DD') as day`,
  )) as [{ day: string }];

  await signIn(page, PERSONA.receptionist);
  await expect(page).toHaveURL(/\/app\/elmwood-dental/);
  await page.goto(`/app/elmwood-dental/appointments?day=${day}`);
  const row = page.getByRole('row').filter({ hasText: f.customer });
  await expect(row).toContainText(f.first.display_name);
  // Tomorrow's booking cannot be checked in yet.
  await expect(row.getByRole('button', { name: 'Check in' })).toHaveCount(0);

  await row.getByRole('button', { name: 'Move' }).click();
  const dialog = page.getByRole('dialog', { name: 'Move appointment' });
  await dialog.getByLabel(/provider|dentist/i).selectOption({ label: f.second.display_name });
  await dialog.getByLabel('New date and start time').fill(`${day}T14:30`);
  await dialog.getByRole('button', { name: 'Move appointment' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Appointment moved')).toBeVisible();
  await expect(row).toContainText(f.second.display_name);

  const [moved] = await queryLocal<{ staff_id: string; local: string; version: number; invoices: number }>(
    `select staff_id, to_char(starts_at at time zone 'Asia/Karachi', 'HH24:MI') as local, version,
            (select count(*)::int from public.invoices i where i.appointment_id = a.id and i.status = 'open') as invoices
       from public.appointments a where id = $1`,
    [id],
  );
  expect(moved).toEqual({ staff_id: f.second.id, local: '14:30', version: 2, invoices: 1 });
  const audit = await queryLocal<{ action: string }>(
    `select action from public.audit_events where resource_id = $1 order by occurred_at`,
    [id],
  );
  expect(audit.map((a) => a.action)).toContain('appointment.rescheduled');
});

test('a no-show asks for confirmation and can be restored the same day', async ({ page }, info) => {
  test.setTimeout(60_000);
  // Works all day, so a booking that started a few minutes ago is inside the roster whatever the time.
  const f = await seedFixture(`ns${info.project.name.replace(/[^a-z0-9]/gi, '')}`, ['00:00', '23:59']);
  const id = await seedBooking(f, f.first.id, `now() - interval '5 minutes'`);

  await signIn(page, PERSONA.receptionist);
  await expect(page).toHaveURL(/\/app\/elmwood-dental/);
  await page.goto('/app/elmwood-dental/frontdesk');
  const row = page.getByRole('row').filter({ hasText: f.customer });
  await row.getByRole('button', { name: 'No-show' }).click();
  const confirm = page.getByRole('dialog', { name: 'No-show' });
  await expect(confirm).toContainText('Mark this appointment as a no-show?');
  await confirm.getByRole('button', { name: 'Keep appointment' }).click();
  await expect(confirm).toBeHidden();
  const [unchanged] = await queryLocal<{ status: string }>(
    `select status from public.appointments where id = $1`,
    [id],
  );
  expect(unchanged!.status).toBe('confirmed');

  await row.getByRole('button', { name: 'No-show' }).click();
  await page.getByRole('dialog', { name: 'No-show' }).getByRole('button', { name: 'No-show' }).click();
  await expect(row.getByRole('button', { name: 'Restore' })).toBeVisible();
  await row.getByRole('button', { name: 'Restore' }).click();
  await expect(row.getByRole('button', { name: 'Check in' })).toBeVisible();
  const [restored] = await queryLocal<{ status: string; invoice: string }>(
    `select a.status, i.status as invoice from public.appointments a join public.invoices i on i.appointment_id = a.id
      where a.id = $1`,
    [id],
  );
  expect(restored).toEqual({ status: 'confirmed', invoice: 'open' });
});

test('cancelling a paid booking says the payment needs a refund', async ({ page }, info) => {
  test.setTimeout(60_000);
  const f = await seedFixture(`pd${info.project.name.replace(/[^a-z0-9]/gi, '')}`);
  const id = await seedBooking(f, f.first.id, tomorrowAt('15:00'));
  await queryLocal(
    `update public.invoices set paid_paisa = 150000, status = 'paid' where appointment_id = $1`,
    [id],
  );
  const [{ day }] = (await queryLocal<{ day: string }>(
    `select to_char((now() at time zone 'Asia/Karachi')::date + 1, 'YYYY-MM-DD') as day`,
  )) as [{ day: string }];

  await signIn(page, PERSONA.receptionist);
  await expect(page).toHaveURL(/\/app\/elmwood-dental/);
  await page.goto(`/app/elmwood-dental/appointments?day=${day}`);
  const row = page.getByRole('row').filter({ hasText: f.customer });
  await row.getByRole('button', { name: 'Cancel' }).click();
  const confirm = page.getByRole('dialog', { name: 'Cancel' });
  await expect(confirm).toContainText('Rs 1,500 was paid on it');
  await expect(confirm).toContainText('refund it from Payments');
  await confirm.getByRole('button', { name: 'Keep appointment' }).click();
  await expect(confirm).toBeHidden();
});

test('free times show open slots per provider and fill the booking form', async ({ page }, info) => {
  test.setTimeout(60_000);
  const f = await seedFixture(`ft${info.project.name.replace(/[^a-z0-9]/gi, '')}`);
  await seedBooking(f, f.first.id, tomorrowAt('11:00'));
  const [{ day }] = (await queryLocal<{ day: string }>(
    `select to_char((now() at time zone 'Asia/Karachi')::date + 1, 'YYYY-MM-DD') as day`,
  )) as [{ day: string }];

  await signIn(page, PERSONA.receptionist);
  await expect(page).toHaveURL(/\/app\/elmwood-dental/);
  await page.goto('/app/elmwood-dental/quick-book');
  const form = page.getByRole('form', { name: 'Create appointment' });
  await form.getByLabel('Branch').selectOption(BRANCH);
  await form.getByLabel('Service', { exact: true }).selectOption(f.serviceId);

  const free = form.getByRole('region', { name: 'Free times' });
  await free.getByLabel('Day').fill(day);
  const first = free.getByRole('group', { name: f.first.display_name });
  await expect(first.getByRole('button', { name: `${f.first.display_name} at 10:30` })).toBeVisible();
  // 11:00 is booked; the 30-minute service cannot start at 10:45 or 11:15 either.
  await expect(first.getByRole('button', { name: `${f.first.display_name} at 11:00` })).toHaveCount(0);
  await expect(first.getByRole('button', { name: `${f.first.display_name} at 10:45` })).toHaveCount(0);
  await expect(first.getByRole('button', { name: `${f.first.display_name} at 11:15` })).toHaveCount(0);
  // The other provider is free then.
  await expect(free.getByRole('button', { name: `${f.second.display_name} at 11:00` })).toBeVisible();

  await first.getByRole('button', { name: `${f.first.display_name} at 11:30` }).click();
  await expect(form.getByLabel(/provider|dentist/i)).toHaveValue(f.first.id);
  await expect(form.getByLabel('Date and start time')).toHaveValue(`${day}T11:30`);

  await form.getByRole('combobox', { name: /Search customers/ }).fill(f.phoneLocal);
  await form.getByRole('option', { name: new RegExp(f.customer) }).click();
  await form.getByRole('button', { name: 'Confirm appointment' }).click();
  await expect(page.getByText('Booking confirmed and saved')).toBeVisible();
  const booked = await queryLocal<{ local: string }>(
    `select to_char(starts_at at time zone 'Asia/Karachi', 'HH24:MI') as local from public.appointments
      where staff_id = $1 and status = 'confirmed' order by starts_at`,
    [f.first.id],
  );
  expect(booked.map((b) => b.local)).toEqual(['11:00', '11:30']);
});
