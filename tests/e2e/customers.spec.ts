import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { queryLocal } from './db';
import { PERSONA, openWorkspace } from './helpers';

const PAGE = '/app/elmwood-dental/customers';

/** A synthetic, run-unique Pakistani mobile number (0345 + 7 digits) and its stored form. */
function uniquePhone(offset: number) {
  const digits = String((Date.now() + offset) % 10_000_000).padStart(7, '0');
  return { typed: `0345-${digits}`, e164: `+92345${digits}`, shown: `0345 ${digits}` };
}

async function axe(page: Page) {
  const results = await new AxeBuilder({ page }).disableRules(['color-contrast']).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

async function openCustomers(page: Page, email: string) {
  await openWorkspace(page, email);
  await page.goto(PAGE);
}

test.describe('FEAT-013 customers', () => {
  test('owner creates, finds, edits, archives, restores and exports customers', async ({ page }, info) => {
    const name = `E2E Customer ${info.project.name} ${Date.now() % 100000}`;
    const phone = uniquePhone(info.project.name === 'desktop' ? 0 : 1);
    await openCustomers(page, PERSONA.owner);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Customers');
    await expect(page.getByText('Customer records')).toBeVisible();
    const directory = page.getByRole('region', { name: 'Customer directory' });
    await expect(directory).toContainText('0300 1110001');
    await axe(page);

    // Create (AC-013-01)
    await page.getByRole('button', { name: 'Add customer' }).click();
    const add = page.getByRole('dialog', { name: 'Add Customer' });
    await add.getByLabel('Full name').fill(name);
    await add.getByLabel('Mobile number').fill(phone.typed);
    await add.getByLabel('Email').fill('e2e.customer@example.test');
    await add.getByLabel('Customer segment').selectOption('returning');
    await add.getByLabel('Tags').fill('Referral, Corporate');
    await add.getByLabel('Messaging opted in').check();
    await axe(page);
    await add.getByRole('button', { name: 'Create record' }).click();
    await expect(add).toBeHidden();
    await expect(page.getByRole('status')).toContainText(`${name} added`);
    const [created] = await queryLocal<{ id: string; phone_e164: string; tags: string[]; opt: boolean }>(
      'select id, phone_e164, tags, marketing_opt_in_at is not null as opt from public.customers where full_name = $1',
      [name],
    );
    expect(created).toMatchObject({ phone_e164: phone.e164, tags: ['Referral', 'Corporate'], opt: true });
    const audit = await queryLocal<{ metadata: Record<string, unknown> }>(
      "select metadata from public.audit_events where action = 'customer.created' and resource_id = $1",
      [created!.id],
    );
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0]!.metadata)).not.toContain(name);

    // Search by number finds it (AC-013-02)
    await page.getByLabel('Search name, number or email').fill(phone.shown);
    await expect(page).toHaveURL(/q=0345/);
    await expect(directory.getByRole('row')).toHaveCount(2);
    await expect(directory).toContainText(name);

    // Duplicate: same name and number → "already exists" with a link to the record (D13-1)
    await page.getByRole('button', { name: 'Add customer' }).click();
    const again = page.getByRole('dialog', { name: 'Add Customer' });
    await again.getByLabel('Full name').fill(name.toLowerCase());
    await again.getByLabel('Mobile number').fill(phone.e164);
    await again.getByRole('button', { name: 'Create record' }).click();
    await expect(again.getByRole('alert')).toContainText('This customer already exists.');
    await again.getByRole('button', { name: `Open ${name}` }).click();
    const profile = page.getByRole('dialog', { name: 'Customer profile' });
    await expect(profile).toContainText(phone.shown);
    await expect(profile).toContainText('Returning · Opted in');

    // Edit (AC-013-03)
    await profile.getByRole('button', { name: 'Edit customer' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit Customer' });
    await edit.getByLabel('Customer segment').selectOption('vip');
    await edit.getByLabel('Internal notes').fill('Prefers evening slots');
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expect(edit).toBeHidden();
    await expect(page.getByRole('status')).toContainText('Customer updated');
    await expect(directory.getByRole('row', { name: new RegExp(name) })).toContainText('VIP');

    // Erasure needs a two-step-verified session (owner signed in with a password only)
    await directory.getByRole('button', { name: `View ${name}` }).click();
    await profile.getByRole('button', { name: 'Erase personal data' }).click();
    const erase = page.getByRole('dialog', { name: 'Erase personal data?' });
    await expect(erase).toContainText('needs two-step verification');
    await expect(erase.getByRole('button', { name: 'Erase permanently' })).toBeDisabled();
    await erase.getByRole('button', { name: 'Cancel' }).click();

    // Archive and restore (AC-013-04)
    await profile.getByRole('button', { name: 'Archive' }).click();
    await page
      .getByRole('dialog', { name: 'Archive customer?' })
      .getByRole('button', { name: 'Archive customer' })
      .click();
    await expect(page.getByRole('status')).toContainText(`${name} archived`);
    await expect(directory.getByRole('row', { name: new RegExp(name) })).toHaveCount(0);
    await page.getByLabel('Status').selectOption('archived');
    await directory.getByRole('button', { name: `View ${name}` }).click();
    await profile.getByRole('button', { name: 'Restore customer' }).click();
    await expect(page.getByRole('status')).toContainText(`${name} restored`);

    const actions = await queryLocal<{ action: string }>(
      'select action from public.audit_events where resource_id = $1 order by id',
      [created!.id],
    );
    expect(actions.map((a) => a.action)).toEqual([
      'customer.created',
      'customer.updated',
      'customer.archived',
      'customer.restored',
    ]);

    // Export (AC-013-06): server-built CSV, audited
    await page.getByRole('button', { name: 'Export CSV' }).click();
    const exportDialog = page.getByRole('dialog', { name: 'Export customers' });
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      exportDialog.getByRole('button', { name: 'Download CSV' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^customers-elmwood-dental-\d{4}-\d{2}-\d{2}\.csv$/);
    const csv = await readFile((await download.path())!, 'utf8');
    expect(csv).toContain('Customer ID,Name,Phone,Email,Segment');
    expect(csv).toContain(`${name},${phone.shown},e2e.customer@example.test,VIP`);
    expect(csv).not.toContain('Prefers evening slots');
    await expect(page.getByRole('status')).toContainText(/Exported \d+ customers/);
    const exported = await queryLocal(
      "select 1 from public.audit_events where action = 'customer.exported' and actor_user_id = (select id from auth.users where email = $1) and occurred_at > now() - interval '2 minutes'",
      [PERSONA.owner],
    );
    expect(exported.length).toBeGreaterThan(0);
  });

  test('a shared family number needs confirmation before a separate record is saved', async ({
    page,
  }, info) => {
    const name = `E2E Family ${info.project.name} ${Date.now() % 100000}`;
    await openCustomers(page, PERSONA.owner);
    await page.getByRole('button', { name: 'Add customer' }).click();
    const add = page.getByRole('dialog', { name: 'Add Customer' });
    await add.getByLabel('Full name').fill(name);
    await add.getByLabel('Mobile number').fill('0300 1110001');
    await add.getByRole('button', { name: 'Create record' }).click();
    await expect(add.getByRole('alert')).toContainText(
      'This phone number already belongs to another customer.',
    );
    await expect(add.getByRole('alert')).toContainText('Ali Raza');
    await add.getByRole('button', { name: 'Save as a separate customer' }).click();
    await expect(add).toBeHidden();
    await expect(page.getByRole('status')).toContainText(`${name} added`);
    const rows = await queryLocal(
      "select 1 from public.customers where full_name = $1 and phone_e164 = '+923001110001'",
      [name],
    );
    expect(rows).toHaveLength(1);
  });

  test('a Mobile Booking Agent gets minimal search and inline creation only', async ({ page }, info) => {
    const name = `E2E Inline ${info.project.name} ${Date.now() % 100000}`;
    const phone = uniquePhone(info.project.name === 'desktop' ? 2 : 3);
    await openCustomers(page, PERSONA.booking);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Customer lookup');
    await expect(page.getByRole('region', { name: 'Customer directory' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);

    const search = page.getByRole('combobox', { name: 'Search customers by phone number or name' });
    await search.fill('030');
    await expect(page.getByText('Type the full phone number')).toBeVisible();
    await search.fill('0300 1110001');
    const results = page.getByRole('listbox', { name: 'Matching customers' });
    // Everyone on the shared family number (other tests may add more family members)
    for (const person of ['Ali Raza', 'Ayesha Tariq', 'Hamza Ashraf'])
      await expect(results.getByRole('option', { name: new RegExp(person) })).toBeVisible();
    await expect(results).toContainText('0300 *******');
    await expect(results).not.toContainText('1110001');
    await expect(results).not.toContainText('@example');
    await axe(page);

    await page.getByRole('button', { name: 'Add new customer without leaving booking' }).click();
    const form = page.getByRole('form', { name: 'New customer' });
    await expect(form.getByLabel('Mobile / family phone')).toHaveValue('0300 1110001');
    await form.getByLabel('Customer full name').fill(name);
    await form.getByLabel('Mobile / family phone').fill(phone.typed);
    await form.getByRole('button', { name: 'Save & select customer' }).click();
    await expect(page.getByText(`Selected: ${name}`)).toBeVisible();
    const [row] = await queryLocal<{ notes: string | null; created_by_email: string }>(
      'select c.notes, u.email as created_by_email from public.customers c join auth.users u on u.id = c.created_by where c.full_name = $1',
      [name],
    );
    expect(row).toEqual({ notes: null, created_by_email: PERSONA.booking });

    // Picking an existing customer from the search
    await search.fill('Ayesha');
    await expect(results.getByRole('option', { name: /Ayesha Tariq/ })).toBeVisible();
    // keyboard combobox pattern: arrow to the option, Enter selects it
    await search.press('ArrowDown');
    await expect(results.getByRole('option', { name: /Ayesha Tariq/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await search.press('Enter');
    await expect(page.getByText('Selected: Ayesha Tariq')).toBeVisible();
    await axe(page);
  });

  test('a Receptionist edits but cannot export or erase', async ({ page }) => {
    await openCustomers(page, PERSONA.receptionist);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Customers');
    await expect(page.getByRole('button', { name: 'Add customer' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
    const directory = page.getByRole('region', { name: 'Customer directory' });
    await page.getByLabel('Search name, number or email').fill('Saad Ahmed');
    await expect(page).toHaveURL(/q=Saad/);
    await directory.getByRole('button', { name: 'View Saad Ahmed' }).click();
    const profile = page.getByRole('dialog', { name: 'Customer profile' });
    await expect(profile).toContainText('Prefers afternoon slots');
    await expect(profile.getByRole('button', { name: 'Edit customer' })).toBeVisible();
    await expect(profile.getByRole('button', { name: 'Erase personal data' })).toHaveCount(0);
    await axe(page);
  });

  test('a Service Provider gets the minimal lookup without creation (no customer.view until FEAT-014)', async ({
    page,
  }) => {
    await openCustomers(page, PERSONA.provider);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Customer lookup');
    await expect(page.getByRole('button', { name: 'Add new customer without leaving booking' })).toHaveCount(
      0,
    );
    await expect(page.getByRole('link', { name: 'Customers' })).toHaveCount(0);
  });
});
