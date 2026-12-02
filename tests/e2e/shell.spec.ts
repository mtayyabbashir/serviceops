import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { PERSONA, openWorkspace } from './helpers';

const HOME = '/app/elmwood-dental';

test.describe('FEAT-001 application shell (signed in as the Elmwood owner)', () => {
  test.beforeEach(async ({ page }) => {
    await openWorkspace(page, PERSONA.owner);
  });

  test('AC-001-01: root redirects a signed-in user to their workspace', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/app\/elmwood-dental$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Business overview');
    await expect(page.getByRole('region', { name: 'Business statistics' })).toBeVisible();
  });

  test('AC-001-04: navigation opens a placeholder, marks it active and updates the breadcrumb', async ({
    page,
    isMobile,
  }) => {
    await page.goto(HOME);
    if (isMobile) await page.getByRole('button', { name: 'Open menu' }).click();
    await page.getByRole('link', { name: 'Customers', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/elmwood-dental\/customers$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Customers');
    await expect(page.locator('.breadcrumb strong')).toHaveText('Customers');
    await expect(page.getByRole('link', { name: 'Customers', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page).toHaveTitle('Customers · ServiceOps');
  });

  test('AC-001-05: mobile menu opens and closes via overlay and Escape', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'mobile only');
    await page.goto(HOME);
    const menu = page.getByRole('button', { name: 'Open menu' });
    await menu.click();
    await expect(page.locator('aside.sidebar')).toHaveClass(/open/);
    await page.locator('.mobile-overlay.open').click({ position: { x: 370, y: 400 } });
    await expect(page.locator('aside.sidebar')).not.toHaveClass(/open/);
    await menu.click();
    await page.keyboard.press('Escape');
    await expect(page.locator('aside.sidebar')).not.toHaveClass(/open/);
  });

  test('closed mobile menu is out of the tab order; focus moves in on open and back on close', async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, 'mobile only');
    await page.goto(HOME);
    const sidebar = page.locator('aside.sidebar');
    await expect(sidebar).toHaveAttribute('inert', '');
    // Tab through the start of the page: focus must never land inside the closed sidebar.
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => !!document.activeElement?.closest('aside.sidebar'))).toBe(false);
    }
    const menu = page.getByRole('button', { name: 'Open menu' });
    await menu.click();
    await expect(sidebar).not.toHaveAttribute('inert', '');
    await expect(page.getByRole('link', { name: 'Overview', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(sidebar).toHaveAttribute('inert', '');
    await expect(page.getByRole('button', { name: 'Open menu' })).toBeFocused();
  });

  test('desktop sidebar is never inert', async ({ page, isMobile }) => {
    test.skip(!!isMobile, 'desktop only');
    await page.goto(HOME);
    await expect(page.locator('aside.sidebar')).not.toHaveAttribute('inert', '');
  });

  test('tapping the current page in the mobile menu closes it', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'mobile only');
    await page.goto(HOME);
    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.getByRole('link', { name: 'Overview', exact: true }).click();
    await expect(page.locator('aside.sidebar')).not.toHaveClass(/open/);
  });

  test('mobile top bar keeps the user menu on screen (deviation D-UI-01)', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'mobile only');
    await page.goto(HOME);
    const box = await page.locator('.role-trigger').boundingBox();
    const width = page.viewportSize()!.width;
    expect(box).not.toBeNull();
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  });

  test('AC-001-07: no serious or critical accessibility violations', async ({ page }) => {
    for (const path of [HOME, `${HOME}/customers`]) {
      await page.goto(path);
      const results = await new AxeBuilder({ page })
        // TD-14: prototype muted-text contrast is tracked as known debt and fixed in a documented decision.
        .disableRules(['color-contrast'])
        .analyze();
      const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(serious.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
    }
  });

  test('unknown tenant, unknown section and dev gallery (production build) return 404', async ({ page }) => {
    for (const path of ['/app/other-business', `${HOME}/not-a-module`, '/dev/ui']) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(404);
    }
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  });

  test('AC-001-09: baseline security headers are present and the framework is not advertised', async ({
    request,
  }) => {
    const res = await request.get(HOME);
    const h = res.headers();
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['x-frame-options']).toBe('DENY');
    expect(h['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(h['permissions-policy']).toContain('camera=()');
    expect(h['x-powered-by']).toBeUndefined();
  });

  test('integrated navigation opens linked module routes', async ({ page, isMobile }) => {
    test.setTimeout(120_000);
    const modules = [
      ['Appointment checklists', 'appointment-checklist'],
      ['Sales pipeline', 'leads'],
      ['Tasks & approvals', 'tasks'],
      ['Packages & memberships', 'packages'],
      ['Inventory & purchasing', 'inventory'],
      ['Reports & analytics', 'analytics'],
      ['Help & support', 'support'],
    ] as const;
    for (const [label, route] of modules) {
      if (isMobile) await page.getByRole('button', { name: 'Open menu' }).click();
      await page.locator('aside.sidebar').getByRole('link', { name: label, exact: true }).click();
      await expect(page).toHaveURL(new RegExp('/app/elmwood-dental/' + route + '
    await page.goto(HOME);
    // Exclude only live numeric values, not labels, layout, navigation or controls.
    const style = '.stat-value, .top-actions .head-icon > span[aria-hidden="true"] { visibility: hidden; }';
    await page.screenshot({
      path: `${test.info().project.outputDir}/fresh/overview-${test.info().project.name}.png`,
      animations: 'disabled',
      style,
    });
    // A missing golden must fail rather than silently create and approve a new one.
    await expect(page).toHaveScreenshot('integrated-overview.png', {
      fullPage: false,
      animations: 'disabled',
      style,
    });
  });
});
));
      await expect(page.locator('.breadcrumb strong')).not.toHaveText('Workspace');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(/Access denied|Page not found/);
    }
  });

  test('AC-001-06: visual snapshot of the integrated shell', async ({ page }) => {
    await page.goto(HOME);
    // Preserve the candidate render even when the visual assertion fails; do not auto-approve it.
    await page.screenshot({
      path: `${test.info().project.outputDir}/fresh/overview-${test.info().project.name}.png`,
      animations: 'disabled',
    });
    await expect(page).toHaveScreenshot('overview.png', { fullPage: false, animations: 'disabled' });
  });
});
