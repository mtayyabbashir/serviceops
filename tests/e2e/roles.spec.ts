import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { queryLocal } from './db';
import { PERSONA, openWorkspace } from './helpers';

const PAGE = '/app/elmwood-dental/permissions';
const unique = (label: string, project: string) => `E2E ${label} ${project} ${Date.now() % 100000}`;

async function openRoles(page: Page) {
  await openWorkspace(page, PERSONA.owner);
  await page.goto(PAGE);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('User roles & permissions');
}

test.describe('FEAT-004 roles & permissions', () => {
  test('AC-004-01/10: the owner creates, edits, archives and restores a custom role', async ({
    page,
  }, info) => {
    const name = unique('Senior Desk', info.project.name);
    await openRoles(page);
    await expect(page.getByRole('region', { name: 'Role directory' })).toContainText('Business Admin');

    await page.getByRole('button', { name: 'Create custom role' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create custom role' });
    await dialog.getByLabel('Role name').fill(name);
    await dialog.getByLabel('Description').fill('Front desk lead');
    await dialog
      .getByRole('checkbox', { name: /View appointments\s/ })
      .first()
      .check();
    await dialog.getByRole('checkbox', { name: /appointment\.create/ }).check();
    await dialog.getByRole('button', { name: 'Create role' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('status')).toContainText('Custom role created');
    const directory = page.getByRole('region', { name: 'Role directory' });
    const row = directory.getByRole('row', { name: new RegExp(name) });
    await expect(row).toContainText('Custom');

    const [created] = await queryLocal<{ id: string; codes: string[] }>(
      `select r.id, array_agg(rp.permission_code order by rp.permission_code) as codes
         from public.roles r join public.role_permissions rp on rp.role_id = r.id
        where r.name = $1 group by r.id`,
      [name],
    );
    expect(created?.codes).toEqual(['appointment.create', 'appointment.view']);
    const audit = await queryLocal(
      "select 1 from public.audit_events where action = 'role.created' and resource_id = $1",
      [created!.id],
    );
    expect(audit).toHaveLength(1);

    await row.getByRole('button', { name: `Edit ${name}` }).click();
    const edit = page.getByRole('dialog', { name: 'Edit custom role' });
    await edit.getByRole('checkbox', { name: /payment\.record/ }).check();
    await edit.getByRole('button', { name: 'Save role' }).click();
    await expect(edit).toBeHidden();
    await expect(page.getByRole('status')).toContainText('Role saved');

    await page.getByRole('button', { name: `Archive ${name}` }).click();
    await page
      .getByRole('dialog', { name: 'Archive role?' })
      .getByRole('button', { name: 'Archive role' })
      .click();
    await expect(page.getByRole('status')).toContainText(`${name} archived`);
    await expect(directory.getByRole('row', { name: new RegExp(name) })).toHaveCount(0);
    await page.getByRole('button', { name: /Show archived/ }).click();
    await page.getByRole('button', { name: `Restore ${name}` }).click();
    await expect(page.getByRole('status')).toContainText(`${name} restored`);

    const actions = await queryLocal<{ action: string }>(
      'select action from public.audit_events where resource_id = $1 order by id',
      [created!.id],
    );
    expect(actions.map((a) => a.action)).toEqual([
      'role.created',
      'role.updated',
      'role.archived',
      'role.restored',
    ]);
  });

  test('AC-004-03/04: reserved names and mobile high-privilege are refused with clear messages', async ({
    page,
  }) => {
    await openRoles(page);
    await page.getByRole('button', { name: 'Create custom role' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create custom role' });
    await dialog.getByLabel('Role name').fill('Receptionist');
    await dialog.getByRole('checkbox', { name: /appointment\.create/ }).check();
    await dialog.getByRole('button', { name: 'Create role' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'That name belongs to a built-in role. Choose a different name.',
    );

    await dialog.getByRole('checkbox', { name: /payment\.refund/ }).check();
    await dialog.getByLabel('Workspace experience').selectOption('mobile');
    await expect(dialog.getByRole('alert').last()).toContainText(
      'Mobile-first roles can’t include high-privilege permissions',
    );
    await expect(dialog.getByRole('button', { name: 'Create role' })).toBeDisabled();
  });

  test('FR-004-06: built-in roles are read-only and can be used as a template', async ({ page }) => {
    await openRoles(page);
    await page.getByRole('button', { name: 'View Receptionist' }).click();
    const view = page.getByRole('dialog', { name: 'Receptionist' });
    await expect(view).toContainText('Built-in role (read-only)');
    await view.getByRole('button', { name: 'Close' }).last().click();
    await page.getByRole('button', { name: 'Use as template: Receptionist' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create custom role' });
    await expect(dialog.getByLabel('Role name')).toHaveValue('Receptionist (custom)');
    await expect(dialog.getByRole('checkbox', { name: /appointment\.create/ })).toBeChecked();
  });

  test('AC-004-09: a receptionist sees the no-access page', async ({ page }) => {
    await openWorkspace(page, PERSONA.receptionist);
    await page.goto(PAGE);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('No access');
    await expect(page.getByRole('button', { name: 'Create custom role' })).toHaveCount(0);
  });

  test('roles page has no detectable accessibility violations', async ({ page }) => {
    await openRoles(page);
    // TD-14: prototype muted-text contrast is known debt (same exclusion as the shell tests).
    const results = await new AxeBuilder({ page }).disableRules(['color-contrast']).analyze();
    expect(results.violations).toEqual([]);
    await page.getByRole('button', { name: 'Create custom role' }).click();
    const dialogResults = await new AxeBuilder({ page })
      .include('[role="dialog"]')
      .disableRules(['color-contrast'])
      .analyze();
    expect(dialogResults.violations).toEqual([]);
  });
});
