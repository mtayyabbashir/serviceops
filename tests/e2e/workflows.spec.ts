import { expect, test } from '@playwright/test';
import { PERSONA, signIn } from './helpers';

test('workflow manager can access the automation builder', async ({ page }) => {
  await signIn(page, PERSONA.owner, { next: '/app/elmwood-dental/workflows' });
  await expect(page.getByRole('heading', { name: 'Workflow automation', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Create automation rule' })).toBeVisible();
  await page.getByLabel('Trigger', { exact: true }).selectOption('appointment.status_changed');
  await expect(
    page.getByLabel('Condition', { exact: true }).getByRole('option', { name: 'No show', exact: true }),
  ).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Execution and approval history' })).toBeVisible();
});
