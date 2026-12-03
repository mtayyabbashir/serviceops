import { expect, test } from '@playwright/test';
import { PERSONA, signIn } from './helpers';
import { queryLocal } from './db';
import { totp } from './totp';

// This suite runs serially against the synthetic local database. Never alter remote factors.
test.afterEach(async () => {
  await queryLocal(
    'delete from auth.mfa_factors where user_id = (select id from auth.users where email = $1)',
    [PERSONA.owner],
  );
});

test('owner creates a reusable template and a campaign draft without sending mail', async ({
  page,
}, info) => {
  test.setTimeout(60_000);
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
  await expect(template.getByRole('status')).toHaveText('Permission and verified MFA are required.');
  await page.getByRole('link', { name: 'Set up two-step verification in your profile' }).click();
  await page.getByRole('button', { name: 'Set up two-step verification' }).click();
  const secret = (await page.getByTestId('totp-secret').textContent())!.trim();
  await page.getByLabel('Authentication code').fill(totp(secret));
  await page.getByRole('button', { name: 'Turn on two-step verification' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Two-step verification is on' })).toBeVisible();
  await page.goto('/app/elmwood-dental/campaigns');
  await template.getByLabel('Template name').fill(name);
  await template.getByLabel('Email subject').fill('Synthetic campaign subject');
  await template.getByLabel('Message', { exact: true }).fill('Synthetic marketing content');
  await template.getByRole('button', { name: 'Create template' }).click();
  await expect(template.getByRole('status')).toHaveText('Saved.');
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
