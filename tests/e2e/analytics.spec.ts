import { expect, test } from '@playwright/test';
import { PERSONA, signIn } from './helpers';

test.describe('FEAT-023 Reports and analytics', () => {
  test('owner loads reports, filters dates and downloads a CSV', async ({ page }) => {
    await signIn(page, PERSONA.owner, { next: '/app/elmwood-dental/analytics' });
    await expect(page.getByRole('heading', { name: 'Reports & analytics' })).toBeVisible();
    await page.getByLabel('From', { exact: true }).fill('2026-11-01');
    await page.getByLabel('To', { exact: true }).fill('2026-11-30');
    await page.getByRole('button', { name: 'Apply filters' }).click();
    await expect(page.getByRole('heading', { name: 'Reporting coverage' })).toBeVisible();
    const link = page.getByRole('link', { name: 'Export CSV' });
    const href = await link.getAttribute('href');
    expect(href).toBeTruthy();
    const res = await page.request.get(href!);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('text/csv');
    expect(await res.text()).toContain('"Section","Group","Metric","Value","Unit"');
  });

  test('provider cannot open reporting or export data', async ({ page }) => {
    await signIn(page, PERSONA.provider, { next: '/app/elmwood-dental/analytics' });
    await expect(page.getByRole('heading', { name: 'No access', exact: true })).toBeVisible();
    const res = await page.request.get('/app/elmwood-dental/analytics/export?from=2026-11-01&to=2026-11-30');
    expect(res.status()).toBe(403);
  });
});
