import { expect, test } from '@playwright/test';
import { PERSONA, signIn } from './helpers';

test.describe('FEAT-022 Tasks', () => {
  test('owner assigns work and sees the task in the queue', async ({ page }, info) => {
    await signIn(page, PERSONA.owner, { next: '/app/elmwood-dental/tasks' });
    await expect(page.getByRole('heading', { name: 'Tasks & approvals' })).toBeVisible();
    const form = page.locator('form').filter({
      has: page.getByRole('button', { name: 'Assign task', exact: true }),
    });
    const title = 'E2E Task ' + info.project.name + ' ' + Date.now();
    await form.getByLabel('Title', { exact: true }).fill(title);
    await form.getByLabel('Assignee', { exact: true }).selectOption({ index: 1 });
    await form
      .getByLabel('Due date (Pakistan time)')
      .fill(new Date(Date.now() + 86400000 + 5 * 3600000).toISOString().slice(0, 16));
    await form.getByRole('button', { name: 'Assign task', exact: true }).click();
    const task = page.getByRole('link', { name: title, exact: true });
    await expect(task).toBeVisible();
    await task.click();
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Activity and approval history' })).toBeVisible();
  });

  test('provider sees personal tasks but no assignment controls', async ({ page }) => {
    await signIn(page, PERSONA.provider, { next: '/app/elmwood-dental/tasks' });
    await expect(page.getByRole('heading', { name: 'Tasks & approvals' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Assign task', exact: true })).toHaveCount(0);
  });
});
