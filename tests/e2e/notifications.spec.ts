import { expect, test } from '@playwright/test';
import { PERSONA, signIn } from './helpers';

test('workspace member can open the notification centre and change a preference', async ({ page }) => {
  await signIn(page, PERSONA.receptionist, { next: '/app/elmwood-dental/notifications' });
  await expect(page.getByRole('heading', { name: 'Notification Centre', exact: true })).toBeVisible();
  const bell = page.getByRole('link', { name: /^Notifications(?:,|$)/ });
  await expect(bell).toBeVisible();
  await bell.click();
  const row = page
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: 'appointments', exact: true }) })
    .filter({ has: page.getByRole('button', { name: /(?:Mute|Enable) appointments/ }) });
  const action = row.getByRole('button', { name: /(?:Mute|Enable) appointments/ });
  const label = await action.innerText();
  await action.click();
  await expect(
    row.getByRole('button', { name: label.includes('Mute') ? 'Enable appointments' : 'Mute appointments' }),
  ).toBeVisible();
  await row
    .getByRole('button', { name: label.includes('Mute') ? 'Enable appointments' : 'Mute appointments' })
    .click();
  await expect(row.getByRole('button', { name: label })).toBeVisible();
  await page.getByRole('button', { name: 'Mark all active notifications as read' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
});
