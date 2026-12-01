import { expect, test } from '@playwright/test';
import { PERSONA, signIn } from './helpers';

test('owner creates a reusable template and a campaign draft without sending mail', async ({
  page,
}, info) => {
  await signIn(page, PERSONA.owner, { next: '/app/elmwood-dental/campaigns' });
  await expect(page.getByRole('heading', { name: 'Messaging & campaigns', exact: true })).toBeVisible();
  const name = 'Synthetic template ' + info.project.name + ' ' + Date.now();
  const template = page
    .locator('form')
    .filter({ has: page.getByRole('button', { name: 'Create template', exact: true }) });
  await template.getByLabel('Template name').fill(name);
  await template.getByLabel('Email subject').fill('Synthetic campaign subject');
  await template.getByLabel('Message', { exact: true }).fill('Synthetic marketing content');
  await template.getByRole('button', { name: 'Create template' }).click();
  const draft = page
    .locator('form')
    .filter({ has: page.getByRole('button', { name: 'Create draft', exact: true }) });
  await expect(draft).toBeVisible();
  await draft.getByLabel('Campaign name').fill(name);
  await draft.getByLabel('Template', { exact: true }).selectOption({ label: name });
  await draft.getByRole('button', { name: 'Create draft' }).click();
  const campaign = page.getByRole('link', { name, exact: true });
  await expect(campaign).toBeVisible();
  await campaign.click();
  await expect(page.getByRole('heading', { name: 'Audience and message preview' })).toBeVisible();
});
