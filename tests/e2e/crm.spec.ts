import { expect, test } from '@playwright/test';
import { PERSONA, signIn } from './helpers';

test.describe('FEAT-021 CRM', () => {
  test('owner creates a lead, moves it, records an activity and marks it lost', async ({ page }, info) => {
    await signIn(page, PERSONA.owner, { next: '/app/elmwood-dental/leads' });
    await expect(page.getByRole('heading', { name: 'CRM & sales pipeline' })).toBeVisible();
    const name = 'E2E CRM ' + info.project.name + ' ' + Date.now();
    const create = page
      .locator('form')
      .filter({ has: page.getByRole('button', { name: 'Add lead', exact: true }) });
    await create.getByLabel('Name', { exact: true }).fill(name);
    await create.getByLabel('Estimated value (PKR)').fill('10000');
    await create.getByLabel('Probability (%)').fill('50');
    await create.getByRole('button', { name: 'Add lead' }).click();
    const lead = page.getByRole('link', { name, exact: true });
    await expect(lead).toBeVisible();
    const card = page.locator('article').filter({ has: lead });
    await card.getByLabel('Stage', { exact: true }).selectOption({ label: 'Qualified' });
    await card.getByRole('button', { name: 'Move', exact: true }).click();
    await expect(
      page
        .locator('section.card')
        .filter({ has: page.getByRole('heading', { name: 'Qualified', exact: true }) })
        .filter({ has: lead })
        .last(),
    ).toBeVisible();
    await lead.click();
    const activity = page.locator('form').filter({ has: page.getByRole('button', { name: 'Log activity' }) });
    await activity.getByLabel('Details').fill('Browser test activity');
    await activity.getByRole('button', { name: 'Log activity' }).click();
    await expect(page.getByRole('cell', { name: 'Browser test activity' })).toBeVisible();
    const followup = page
      .locator('form')
      .filter({ has: page.getByRole('button', { name: 'Schedule follow-up' }) });
    await followup.getByLabel('Title').fill('Browser test follow-up');
    const due = new Date(Date.now() + 86400000 + 5 * 3600000).toISOString().slice(0, 16);
    await followup.getByLabel('Due (Pakistan time)').fill(due);
    await followup.getByRole('button', { name: 'Schedule follow-up' }).click();
    await expect(page.getByRole('cell', { name: 'Browser test follow-up' }).first()).toBeVisible();
    page.on('dialog', (dialog) => dialog.accept());
    const lose = page.locator('form').filter({ has: page.getByRole('button', { name: 'Mark lost' }) });
    await lose.getByLabel('Reason').fill('Browser test closed');
    await lose.getByRole('button', { name: 'Mark lost' }).click();
    await expect(lead).toHaveCount(0);
    await page.goto('/app/elmwood-dental/leads?status=lost');
    await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
  });

  test('service provider cannot open the CRM workspace', async ({ page }) => {
    await signIn(page, PERSONA.provider, { next: '/app/elmwood-dental/leads' });
    await expect(page.getByRole('heading', { name: 'No access', exact: true })).toBeVisible();
  });
});
