import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { queryLocal } from './db';
import { PERSONA, openWorkspace } from './helpers';

/** Gulberg Branch Manager seeded for FEAT-011 (supabase/seed.sql). */
const BRANCH_MANAGER = 'branch.manager@elmwood.test';
const SERVICES = '/app/elmwood-dental/services';
const RESOURCES = '/app/elmwood-dental/resources';
const unique = (label: string, project: string) => `E2E ${label} ${project} ${Date.now() % 100000}`;

async function open(page: Page, email: string, path: string, heading: string) {
  await openWorkspace(page, email);
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
}

async function auditActions(resourceId: string) {
  const rows = await queryLocal<{ action: string }>(
    'select action from public.audit_events where resource_id = $1 order by id',
    [resourceId],
  );
  return rows.map((r) => r.action);
}

test.describe('FEAT-011 services & pricing', () => {
  test('AC-011-01/02/08/09: the owner creates, edits, archives and deletes a service', async ({
    page,
  }, info) => {
    const name = unique('Gum Contouring', info.project.name);
    await open(page, PERSONA.owner, SERVICES, 'Services & pricing');
    const table = page.getByRole('region', { name: 'Service catalogue' });
    await expect(table).toContainText('Teeth Whitening');
    await expect(table).toContainText('Rs 14,000');

    await page.getByRole('button', { name: 'Add service' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add Service' });
    await dialog.getByLabel('Service name').fill(name);
    await dialog.getByLabel('Service category').fill('Cosmetic');
    await dialog.getByLabel('Price (PKR)').fill('12.345');
    await dialog.getByLabel('Duration (minutes)').fill('45');
    await dialog.getByLabel('Required resource').selectOption('Chair');
    await dialog.getByLabel('Cleanup buffer (minutes)').fill('10');
    await dialog.getByRole('button', { name: 'Create service' }).click();
    // Validation: at most two decimals (the dialog stays open with the message).
    await expect(dialog.getByRole('alert')).toContainText('at most 2 decimals');
    await dialog.getByLabel('Price (PKR)').fill('8,500.50');
    await dialog.getByLabel('Deposit (PKR)').fill('2000');
    await dialog.getByRole('button', { name: 'Create service' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('status')).toContainText('Service created successfully');
    const row = table.getByRole('row', { name: new RegExp(name) });
    await expect(row).toContainText('Rs 8,500.50');
    await expect(row).toContainText('45 mins');
    await expect(row).toContainText('Chair');

    const [created] = await queryLocal<{ id: string; price_paisa: string; deposit_paisa: string; n: string }>(
      `select s.id, s.price_paisa::text, s.deposit_paisa::text,
              (select count(*) from public.service_branches b where b.service_id = s.id)::text as n
         from public.services s where s.name = $1`,
      [name],
    );
    expect(created).toMatchObject({ price_paisa: '850050', deposit_paisa: '200000', n: '2' });

    await row.getByRole('button', { name: `Edit ${name}` }).click();
    const edit = page.getByRole('dialog', { name: 'Edit Service' });
    await expect(edit.getByLabel('Price (PKR)')).toHaveValue('8500.50');
    await edit.getByLabel('Price (PKR)').fill('9000');
    await edit.getByLabel('Status').selectOption('archived');
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expect(edit).toBeHidden();
    await expect(page.getByRole('status')).toContainText('Service updated successfully');
    await expect(row).toContainText('Rs 9,000');
    await expect(row).toContainText('archived');

    await row.getByRole('button', { name: `Delete ${name}` }).click();
    await page
      .getByRole('dialog', { name: 'Delete service?' })
      .getByRole('button', { name: 'Delete service' })
      .click();
    await expect(page.getByRole('status')).toContainText(`${name} deleted`);
    await expect(table.getByRole('row', { name: new RegExp(name) })).toHaveCount(0);
    expect(await auditActions(created!.id)).toEqual([
      'service.created',
      'service.archived',
      'service.deleted',
    ]);
  });

  test('AC-011-04: a receptionist reads services and prices but cannot change them', async ({ page }) => {
    await open(page, PERSONA.receptionist, SERVICES, 'Services & pricing');
    const table = page.getByRole('region', { name: 'Service catalogue' });
    await expect(table).toContainText('Root Canal Session');
    await expect(table).toContainText('Rs 11,000');
    await expect(page.getByRole('button', { name: 'Add service' })).toHaveCount(0);
    await expect(table.getByRole('columnheader', { name: 'Actions' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Edit / })).toHaveCount(0);
  });

  test('D11-3/15/16: a branch manager sees view-only rows and locked branches outside their scope', async ({
    page,
  }) => {
    await open(page, BRANCH_MANAGER, SERVICES, 'Services & pricing');
    const table = page.getByRole('region', { name: 'Service catalogue' });
    // Offered at both Elmwood branches, so the Gulberg manager can't change it.
    const row = table.getByRole('row', { name: /Teeth Whitening/ });
    await expect(row).toContainText('View only');
    await expect(row.getByRole('button', { name: 'Edit Teeth Whitening' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Add service' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add Service' });
    await expect(dialog.getByRole('checkbox', { name: /DHA Phase 5/ })).toBeDisabled();
    await expect(dialog.getByRole('checkbox', { name: /DHA Phase 5/ })).not.toBeChecked();
    await expect(dialog.getByRole('checkbox', { name: /Gulberg/ })).toBeChecked();
    await expect(dialog.getByRole('checkbox', { name: /Gulberg/ })).toBeEnabled();
    // Existing categories only (new labels are for business-wide administrators).
    await expect(dialog.getByRole('combobox', { name: /Service category/ })).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    await page.goto(RESOURCES);
    const resources = page.getByRole('region', { name: 'Rooms and resources' });
    await expect(resources).toContainText('Dental Chair C');
    await expect(resources).not.toContainText('Dental Chair A');
    await expect(page.getByRole('button', { name: 'Manage Dental Chair C' })).toBeVisible();
  });

  test('a service provider (own appointments only) sees the no-access page', async ({ page }) => {
    await open(page, PERSONA.provider, SERVICES, 'No access');
    await page.goto(RESOURCES);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('No access');
  });

  test('services page and editor have no detectable accessibility violations', async ({ page }) => {
    await open(page, PERSONA.owner, SERVICES, 'Services & pricing');
    // TD-14: prototype muted-text contrast is known debt (same exclusion as the other suites).
    const results = await new AxeBuilder({ page }).disableRules(['color-contrast']).analyze();
    expect(results.violations).toEqual([]);
    await page.getByRole('button', { name: 'Add service' }).click();
    const dialog = await new AxeBuilder({ page })
      .include('[role="dialog"]')
      .disableRules(['color-contrast'])
      .analyze();
    expect(dialog.violations).toEqual([]);
  });
});

test.describe('FEAT-011 rooms & resources', () => {
  test('AC-011-06/08/09: the owner creates, edits and deletes a resource', async ({ page }, info) => {
    const name = unique('Surgery Room', info.project.name);
    await open(page, PERSONA.owner, RESOURCES, 'Rooms & resources');
    const table = page.getByRole('region', { name: 'Rooms and resources' });
    await expect(table).toContainText('Dental Chair C');
    await expect(table).toContainText('maintenance');

    await page.getByRole('button', { name: 'Add resource' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add Bookable resource' });
    await dialog.getByLabel('Resource name').fill(name);
    await dialog.getByLabel('Resource type').selectOption('Room');
    await dialog.getByLabel('Assigned branch').selectOption({ label: 'Gulberg' });
    await dialog.getByLabel('Capacity').fill('2');
    await dialog.getByRole('button', { name: 'Create resource' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('status')).toContainText('Bookable resource created successfully');
    const row = table.getByRole('row', { name: new RegExp(name) });
    await expect(row).toContainText('Gulberg');
    await expect(row).toContainText('Room');

    await row.getByRole('button', { name: `Manage ${name}` }).click();
    const edit = page.getByRole('dialog', { name: 'Edit Bookable resource' });
    await edit.getByLabel('Status').selectOption('maintenance');
    await edit.getByLabel('Maintenance notes').fill('Air conditioning repair');
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expect(edit).toBeHidden();
    await expect(row).toContainText('maintenance');
    await expect(row).toContainText('Air conditioning repair');

    const [created] = await queryLocal<{ id: string }>('select id from public.resources where name = $1', [
      name,
    ]);
    await row.getByRole('button', { name: `Delete ${name}` }).click();
    await page
      .getByRole('dialog', { name: 'Delete resource?' })
      .getByRole('button', { name: 'Delete resource' })
      .click();
    await expect(page.getByRole('status')).toContainText(`${name} deleted`);
    await expect(table.getByRole('row', { name: new RegExp(name) })).toHaveCount(0);
    expect(await auditActions(created!.id)).toEqual([
      'resource.created',
      'resource.updated',
      'resource.deleted',
    ]);
  });

  test('AC-011-07: a receptionist sees only their branch’s resources, read-only', async ({ page }) => {
    await open(page, PERSONA.receptionist, RESOURCES, 'Rooms & resources');
    const table = page.getByRole('region', { name: 'Rooms and resources' });
    await expect(table).toContainText('Dental Chair A');
    await expect(table).not.toContainText('Dental Chair C'); // Gulberg branch
    await expect(page.getByRole('button', { name: 'Add resource' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Manage / })).toHaveCount(0);
  });

  test('resources page and editor have no detectable accessibility violations', async ({ page }) => {
    await open(page, PERSONA.owner, RESOURCES, 'Rooms & resources');
    const results = await new AxeBuilder({ page }).disableRules(['color-contrast']).analyze();
    expect(results.violations).toEqual([]);
    await page.getByRole('button', { name: 'Add resource' }).click();
    const dialog = await new AxeBuilder({ page })
      .include('[role="dialog"]')
      .disableRules(['color-contrast'])
      .analyze();
    expect(dialog.violations).toEqual([]);
  });
});
