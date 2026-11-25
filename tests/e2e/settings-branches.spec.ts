import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { queryLocal } from './db';
import { PERSONA, openWorkspace } from './helpers';

const SETTINGS = '/app/elmwood-dental/settings';
const BRANCHES = '/app/elmwood-dental/branches';
/** A branch card (list item) by its heading. */
const cardOf = (page: Page, name: string) =>
  page
    .getByRole('list', { name: 'Branches' })
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });
const unique = (label: string, project: string) => `E2E ${label} ${project} ${Date.now() % 100000}`;

async function open(page: Page, email: string, path: string, heading: string) {
  await openWorkspace(page, email);
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
}

async function elmwoodSettings() {
  const [row] = await queryLocal<{ settings: Record<string, unknown>; version: number }>(
    "select settings, settings_version as version from public.tenants where slug = 'elmwood-dental'",
  );
  return row!;
}

test.describe('FEAT-010 business settings', () => {
  test('AC-010-01/09: the owner edits booking policies; the change is stored and audited', async ({
    page,
  }) => {
    await open(page, PERSONA.owner, SETTINGS, 'Business settings');
    const before = await elmwoodSettings();
    const form = page.locator('#settings-form');
    await expect(form.getByLabel('Business display name *')).toHaveValue('Elmwood Dental Studio');
    await expect(page.getByText('Medical appointment capacity')).toBeVisible();

    await form.getByLabel('Cancellation notice (hours)').fill('24');
    await form.getByLabel('Booking lead time (hours)').fill('2');
    await form.getByRole('checkbox', { name: 'Appointment reminders' }).uncheck();
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByRole('status')).toContainText('Business settings saved');

    const after = await elmwoodSettings();
    expect(after.version).toBe(before.version + 1);
    expect(after.settings).toMatchObject({ cancel_hours: 24, lead_hours: 2, send_reminders: false });
    const [audit] = await queryLocal<{ before: string; after: string }>(
      `select metadata #>> '{before,settings,cancel_hours}' as before, metadata #>> '{after,settings,cancel_hours}' as after
         from public.audit_events where action = 'settings.updated'
          and tenant_id = '11111111-1111-4111-8111-111111111111' order by id desc limit 1`,
    );
    expect(audit).toEqual({ before: String(before.settings.cancel_hours), after: '24' });

    // Restore the seeded values (after the first confirmation has gone).
    await expect(page.getByRole('status')).not.toContainText('Business settings saved', { timeout: 8000 });
    await form.getByLabel('Cancellation notice (hours)').fill(String(before.settings.cancel_hours));
    await form.getByLabel('Booking lead time (hours)').fill(String(before.settings.lead_hours));
    await form.getByRole('checkbox', { name: 'Appointment reminders' }).check();
    await form.getByRole('button', { name: 'Save all settings' }).click();
    await expect(page.getByRole('status')).toContainText('Business settings saved');
    await expect.poll(async () => (await elmwoodSettings()).settings).toEqual(before.settings);
  });

  test('AC-010-03: invalid hours and capacity are refused with clear messages', async ({ page }) => {
    await open(page, PERSONA.owner, SETTINGS, 'Business settings');
    const before = await elmwoodSettings();
    const form = page.locator('#settings-form');
    await form.getByLabel('Default closing time *').fill('08:00');
    await form.getByLabel('Maximum additional patients per provider/day').fill('31');
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(form.getByText('Closing time must be after opening time.')).toBeVisible();
    await expect(form.getByText('Additional patients must be between 0 and 30.')).toBeVisible();
    expect((await elmwoodSettings()).version).toBe(before.version);
  });

  test('AC-010-06: a Branch Manager and a receptionist cannot open business settings', async ({ page }) => {
    await open(page, PERSONA.manager, SETTINGS, 'No access');
    await page.context().clearCookies();
    await open(page, PERSONA.receptionist, SETTINGS, 'No access');
    await expect(page.getByRole('button', { name: 'Save settings' })).toHaveCount(0);
  });

  test('settings page has no detectable accessibility violations', async ({ page }) => {
    await open(page, PERSONA.owner, SETTINGS, 'Business settings');
    // TD-14: prototype muted-text contrast is known debt (same exclusion as the shell tests).
    const results = await new AxeBuilder({ page }).disableRules(['color-contrast']).analyze();
    expect(results.violations).toEqual([]);
  });
});

test.describe('FEAT-010 branches', () => {
  test('AC-010-11/13/14/18: the owner adds, edits and suspends a branch', async ({ page }, info) => {
    const name = unique('Branch', info.project.name);
    await open(page, PERSONA.owner, BRANCHES, 'Business branches');
    await expect(cardOf(page, 'DHA Phase 5')).toBeVisible();

    await page.getByRole('button', { name: 'Add branch' }).click();
    const add = page.getByRole('dialog', { name: 'Add branch' });
    await add.getByLabel('Branch name *').fill(name);
    await add.getByLabel('Address').fill('Phase 6, DHA, Lahore');
    await add.getByLabel('Branch phone').fill('042-30011009');
    await add.getByLabel('Opening time *').fill('18:00');
    await add.getByLabel('Closing time *').fill('10:00');
    await add.getByRole('button', { name: 'Add branch' }).click();
    await expect(add.getByText('Closing time must be after opening time.').first()).toBeVisible();
    await add.getByLabel('Opening time *').fill('10:00');
    await add.getByLabel('Closing time *').fill('18:00');
    await add.getByRole('button', { name: 'Add branch' }).click();
    await expect(add).toBeHidden();
    await expect(page.getByRole('status')).toContainText(`${name} added`);
    const card = cardOf(page, name);
    await expect(card).toContainText('10:00 – 18:00');
    await expect(card).toContainText('active');

    await card.getByRole('button', { name: `Edit branch ${name}` }).click();
    const edit = page.getByRole('dialog', { name: 'Edit branch' });
    await edit.getByLabel('Closing time *').fill('19:00');
    await edit.getByRole('button', { name: 'Save branch' }).click();
    await expect(edit).toBeHidden();
    await expect(page.getByRole('status')).toContainText('Branch saved');
    await expect(card).toContainText('10:00 – 19:00');

    await card.getByRole('button', { name: `Edit branch ${name}` }).click();
    await edit.getByLabel('Status *').selectOption('suspended');
    await expect(edit.getByText(/Suspending a branch stops new work there/)).toBeVisible();
    await edit.getByRole('button', { name: 'Save branch' }).click();
    await expect(page.getByRole('status')).toContainText(`${name} suspended`);
    await expect(card).toContainText('suspended');

    const [branch] = await queryLocal<{ id: string; status: string; closes_at: string }>(
      'select id, status, closes_at::text from public.branches where name = $1',
      [name],
    );
    expect(branch).toMatchObject({ status: 'suspended', closes_at: '19:00:00' });
    const actions = await queryLocal<{ action: string }>(
      'select action from public.audit_events where resource_id = $1 order by id',
      [branch!.id],
    );
    expect(actions.map((a) => a.action)).toEqual(['branch.created', 'branch.updated', 'branch.suspended']);
  });

  test('AC-010-15: the only active branch cannot be suspended', async ({ page }) => {
    await open(page, PERSONA.momentumOwner, '/app/momentum-physio/branches', 'Business branches');
    await page.getByRole('button', { name: 'Edit branch Model Town' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit branch' });
    await edit.getByLabel('Status *').selectOption('suspended');
    await edit.getByRole('button', { name: 'Save branch' }).click();
    await expect(edit.getByRole('alert').first()).toContainText('This is your only active branch');
    const [row] = await queryLocal<{ status: string }>(
      "select status from public.branches where name = 'Model Town'",
    );
    expect(row?.status).toBe('active');
  });

  test('AC-010-16: a Branch Manager sees only their branch, read-only; a receptionist has no access', async ({
    page,
  }) => {
    await open(page, PERSONA.manager, BRANCHES, 'Business branches');
    const list = page.getByRole('list', { name: 'Branches' });
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(cardOf(page, 'Gulberg')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add branch' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Edit branch/ })).toHaveCount(0);

    await page.context().clearCookies();
    await open(page, PERSONA.receptionist, BRANCHES, 'No access');
  });

  test('branches page and editor have no detectable accessibility violations', async ({ page }) => {
    await open(page, PERSONA.owner, BRANCHES, 'Business branches');
    const results = await new AxeBuilder({ page }).disableRules(['color-contrast']).analyze();
    expect(results.violations).toEqual([]);
    await page.getByRole('button', { name: 'Edit branch Gulberg' }).click();
    const dialogResults = await new AxeBuilder({ page })
      .include('[role="dialog"]')
      .disableRules(['color-contrast'])
      .analyze();
    expect(dialogResults.violations).toEqual([]);
  });
});
