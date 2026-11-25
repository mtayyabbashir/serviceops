import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { queryLocal } from './db';
import { PERSONA, openWorkspace } from './helpers';

const PAGE = '/app/elmwood-dental/audit';
const unique = (label: string, project: string) => `E2E ${label} ${project} ${Date.now() % 100000}`;

async function createRole(page: Page, name: string) {
  await page.goto('/app/elmwood-dental/permissions');
  await page.getByRole('button', { name: 'Create custom role' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create custom role' });
  await dialog.getByLabel('Role name').fill(name);
  await dialog.getByRole('checkbox', { name: /appointment\.create/ }).check();
  await dialog.getByRole('button', { name: 'Create role' }).click();
  await expect(page.getByRole('status')).toContainText('Custom role created');
}

// TD-14: prototype muted-text contrast is known debt. `seriousOnly`: the shared no-access card has a
// moderate heading-order finding (h1 -> h3) owned by the shell, checked like shell.spec.ts does.
async function axe(page: Page, seriousOnly = false) {
  const results = await new AxeBuilder({ page }).disableRules(['color-contrast']).analyze();
  const violations = seriousOnly
    ? results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
    : results.violations;
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' | ')}`)).toEqual([]);
}

test.describe('FEAT-009 activity & audit', () => {
  test('AC-009-01..05: the owner sees a new role in the log, filters it and opens its details', async ({
    page,
  }, info) => {
    const name = unique('Audit Lead', info.project.name);
    await openWorkspace(page, PERSONA.owner);
    await createRole(page, name);
    const [role] = await queryLocal<{ id: string }>('select id from public.roles where name = $1', [name]);

    await page.goto(PAGE);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Activity & audit');
    const log = page.getByRole('region', { name: 'Activity and audit log' });
    const first = log.getByRole('row').nth(1);
    await expect(first).toContainText('Hassan Malik');
    await expect(first).toContainText('Created a role');
    await expect(first).toContainText('Success');
    await axe(page);

    // Filters: type + outcome (URL-driven), search by the human label.
    await page.getByLabel('Activity type').selectOption('roles');
    await page.getByLabel('Outcome').selectOption('denied');
    await page.getByRole('button', { name: 'Apply filters' }).click();
    await expect(page).toHaveURL(/category=roles/);
    await expect(page.getByText('No activity matches these filters')).toBeVisible();
    await page.getByLabel('Outcome').selectOption('');
    await page.getByLabel('Search activity').fill('created a role');
    await page.getByRole('button', { name: 'Apply filters' }).click();
    await expect(page).toHaveURL(/q=created\+a\+role/);
    const rows = log.getByRole('row');
    await expect(rows.nth(1)).toContainText('Created a role');
    for (const text of (await rows.allInnerTexts()).slice(1)) expect(text).toContain('Created a role');

    // Search by resource id, then open the detail dialog.
    await page.goto(`${PAGE}?q=${role!.id}`);
    await expect(log.getByRole('row')).toHaveCount(2);
    await log.getByRole('button', { name: /View details: Created a role/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Created a role' });
    await expect(dialog).toContainText('Hassan Malik');
    await expect(dialog).toContainText('role.created');
    await expect(dialog.getByRole('definition').first()).toBeVisible();
    await expect(dialog).toContainText(name);
    await expect(dialog).toContainText('appointment.create');
    await axe(page);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // A page past the newest event offers a way back (review nit).
    await page.goto(`${PAGE}?after=999999999`);
    await expect(page.getByText('No logged activity')).toBeVisible();
    await page.getByRole('link', { name: 'Back to newest' }).click();
    await expect(log.getByRole('row').nth(1)).toContainText('Created a role');

    // An out-of-range date is ignored instead of failing the page (review m2).
    await page.goto(`${PAGE}?from=0000-01-01&category=roles`);
    await expect(log.getByRole('row').nth(1)).toContainText('Created a role');

    // Clear resets to the full list.
    await page.goto(`${PAGE}?category=roles`);
    await page.getByRole('link', { name: 'Clear' }).click();
    await expect(page).toHaveURL(new RegExp(`${PAGE}$`));
  });

  test('AC-009-06: CSV export of the current filter is downloaded and audited', async ({ page }, info) => {
    const name = unique('Export', info.project.name);
    await openWorkspace(page, PERSONA.owner);
    await createRole(page, name);
    const [before] = await queryLocal<{ n: string }>(
      "select count(*)::text as n from public.audit_events where action = 'audit.exported'",
    );

    await page.goto(`${PAGE}?category=roles`);
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export log' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^activity-log-elmwood-dental-\d{4}-\d{2}-\d{2}\.csv$/);
    const csv = readFileSync((await download.path())!, 'utf8');
    const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toBe(
      'Time (Asia/Karachi),Performed by,Activity,Action code,Category,Outcome,Resource,IP (masked),Details',
    );
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.slice(1).every((l) => l.includes('Roles & permissions'))).toBe(true);
    expect(csv).toContain(`Hassan Malik,Created a role,role.created`);
    expect(csv).toContain(name);
    await expect(page.getByRole('status')).toContainText(/Exported \d+ events/);

    const [after] = await queryLocal<{ n: string }>(
      "select count(*)::text as n from public.audit_events where action = 'audit.exported'",
    );
    expect(Number(after!.n)).toBe(Number(before!.n) + 1);
    const [entry] = await queryLocal<{ tenant: string; categories: string[]; rows: number }>(
      `select t.slug as tenant, (e.metadata->'filters'->'categories') as categories, (e.metadata->>'row_count')::int as rows
         from public.audit_events e join public.tenants t on t.id = e.tenant_id
        where e.action = 'audit.exported' order by e.id desc limit 1`,
    );
    expect(entry).toMatchObject({ tenant: 'elmwood-dental', categories: ['role.'], rows: lines.length - 1 });

    await page.goto(`${PAGE}?category=audit`);
    await expect(page.getByRole('region', { name: 'Activity and audit log' })).toContainText(
      'Exported the activity log',
    );
  });

  test('AC-009-07: a receptionist gets the no-access page', async ({ page }) => {
    await openWorkspace(page, PERSONA.receptionist);
    await page.goto(PAGE);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('No access');
    await expect(page.getByText('Access restricted')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Activity & audit' })).toHaveCount(0);
    await axe(page, true);
  });
});
