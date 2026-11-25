import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { addDays, localDateOf } from '../../src/modules/staff/availability';
import { queryLocal } from './db';
import { PERSONA, openWorkspace } from './helpers';

const PAGE = '/app/elmwood-dental/roster';
const MANAGER = 'manager.dha@elmwood.test';
const today = () => localDateOf(new Date(), 'Asia/Karachi');

async function openRoster(page: Page, email: string, heading: string) {
  await openWorkspace(page, email);
  await page.goto(PAGE);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
}

async function axe(page: Page) {
  // color-contrast: known prototype palette debt (docs/TECHNICAL_DEBT.md).
  const results = await new AxeBuilder({ page }).disableRules(['color-contrast']).analyze();
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([]);
}

test.describe('FEAT-012 staff, rosters & leave', () => {
  test('AC-012-03/04: a branch manager edits a regular weekly shift and publishes a date roster', async ({
    page,
  }, info) => {
    await openRoster(page, MANAGER, 'Roster & shift management');
    const weekly = page.getByRole('region', { name: 'Regular weekly shifts' });
    await expect(weekly).toContainText('Dr. Zara Haider');
    // Branch scope: Gulberg staff are not visible to the DHA manager.
    await expect(weekly).not.toContainText('Dr. Adeel Farooq');
    await axe(page);

    const end = info.project.name === 'mobile' ? '18:45' : '18:30';
    await page.getByRole('button', { name: 'Edit regular shift for Dr. Zara Haider at DHA Phase 5' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit regular shift' });
    await dialog.getByLabel('Monday ends').fill(end);
    await dialog.getByLabel('Works on Saturday').uncheck();
    await axe(page);
    await dialog.getByRole('button', { name: 'Save regular shift' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('status')).toContainText('Regular shift saved');
    await expect(weekly.getByRole('row', { name: /Dr\. Zara Haider/ })).toContainText(`10:00–${end}`);

    const rows = await queryLocal<{ weekday: number; ends_at: string }>(
      `select h.weekday, to_char(h.ends_at, 'HH24:MI') as ends_at from public.staff_working_hours h
         join public.staff_profiles s on s.id = h.staff_id where s.display_name = 'Dr. Zara Haider' order by weekday`,
    );
    expect(rows.map((r) => r.weekday)).toEqual([1, 2, 3, 4, 5]);
    expect(rows[0]?.ends_at).toBe(end);

    // Outside branch opening hours is refused with a clear message.
    await page.getByRole('button', { name: 'Edit regular shift for Dr. Zara Haider at DHA Phase 5' }).click();
    await dialog.getByLabel('Tuesday starts').fill('07:00');
    await dialog.getByRole('button', { name: 'Save regular shift' }).click();
    await expect(dialog.getByRole('alert')).toContainText('within the branch’s opening hours');
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    // Publish a day off on a project-specific future date, then remove it.
    const day = addDays(today(), info.project.name === 'mobile' ? 16 : 15);
    await page.getByRole('button', { name: 'Publish shift' }).click();
    const publish = page.getByRole('dialog', { name: 'Publish daily shift' });
    await publish.getByLabel('Service provider').selectOption({ label: 'Dr. Zara Haider' });
    await publish.getByLabel('Roster date').fill(day);
    await publish.getByLabel('Roster type').selectOption('day_off');
    await publish.getByLabel('Note').fill(`E2E day off ${info.project.name}`);
    await publish.getByRole('button', { name: 'Save published shift' }).click();
    await expect(publish).toBeHidden();
    const roster = page.getByRole('region', { name: 'Date-specific roster' });
    const entry = roster.getByRole('row', { name: new RegExp(`E2E day off ${info.project.name}`) });
    await expect(entry).toContainText('Day off');
    await entry.getByRole('button', { name: /^Remove roster/ }).click();
    await expect(page.getByRole('status')).toContainText('Date-specific roster removed');
    await expect(entry).toHaveCount(0);
    const audit = await queryLocal<{ action: string }>(
      `select action from public.audit_events where action like 'roster.%'
         and actor_user_id = (select id from auth.users where email = $1) order by id desc limit 3`,
      [MANAGER],
    );
    expect(audit.map((a) => a.action)).toEqual([
      'roster.exception.deleted',
      'roster.exception.created',
      'roster.hours.updated',
    ]);
  });

  test('AC-012-05/06/07: a provider requests leave, cannot approve it, and the manager approves it', async ({
    browser,
  }, info) => {
    const reason = `E2E leave ${info.project.name}`;
    const offset = info.project.name === 'mobile' ? 24 : 20;
    const startsOn = addDays(today(), offset);
    const endsOn = addDays(today(), offset + 1);

    const providerContext = await browser.newContext(info.project.use);
    const provider = await providerContext.newPage();
    await openRoster(provider, PERSONA.provider, 'My roster & leave');
    // Providers see their own week, read-only.
    const weekly = provider.getByRole('region', { name: 'Regular weekly shifts' });
    await expect(weekly).toContainText('Dr. Hamza Qureshi');
    await expect(weekly).toContainText('View only');
    await expect(provider.getByRole('button', { name: 'Publish shift' })).toHaveCount(0);

    await provider.getByRole('button', { name: 'Request leave' }).click();
    const dialog = provider.getByRole('dialog', { name: 'Leave request' });
    await expect(dialog.getByLabel('Employee')).toHaveText('Dr. Hamza Qureshi (me)');
    await dialog.getByLabel('Leave type').selectOption('personal');
    await dialog.getByLabel('Leave start').fill(startsOn);
    await dialog.getByLabel('Leave end').fill(endsOn);
    await dialog.getByLabel('Reason').fill(reason);
    await axe(provider);
    await dialog.getByRole('button', { name: 'Submit request' }).click();
    await expect(dialog).toBeHidden();
    await expect(provider.getByRole('status')).toContainText('Leave request submitted');
    const own = provider
      .getByRole('region', { name: 'Leave requests' })
      .getByRole('row', { name: new RegExp(reason) });
    await expect(own).toContainText('pending');
    await expect(own).toContainText('Awaiting approval');
    await expect(own.getByRole('button', { name: /^Approve/ })).toHaveCount(0);
    await axe(provider);

    // Overlapping request is refused.
    await provider.getByRole('button', { name: 'Request leave' }).click();
    await dialog.getByLabel('Leave start').fill(endsOn);
    await dialog.getByLabel('Leave end').fill(endsOn);
    await dialog.getByLabel('Reason').fill(`${reason} overlap`);
    await dialog.getByRole('button', { name: 'Submit request' }).click();
    await expect(dialog.getByRole('alert')).toContainText('overlaps another pending or approved leave');
    await providerContext.close();

    const managerContext = await browser.newContext(info.project.use);
    const manager = await managerContext.newPage();
    await openRoster(manager, MANAGER, 'Roster & shift management');
    const row = manager
      .getByRole('region', { name: 'Leave requests' })
      .getByRole('row', { name: new RegExp(reason) });
    await expect(row).toContainText('pending');
    await row.getByRole('button', { name: 'Approve leave for Dr. Hamza Qureshi' }).click();
    const confirm = manager.getByRole('dialog', { name: 'Approve leave request?' });
    await confirm.getByRole('button', { name: 'Approve request' }).click();
    await expect(confirm).toBeHidden();
    await expect(manager.getByRole('status')).toContainText('Leave approved');
    await expect(row).toContainText('approved');

    const [leave] = await queryLocal<{ id: string; status: string; decided_by: string }>(
      `select l.id, l.status, l.decided_by::text from public.leave_requests l where l.reason = $1`,
      [reason],
    );
    expect(leave?.status).toBe('approved');
    const audit = await queryLocal(
      "select 1 from public.audit_events where action = 'leave.approved' and resource_id = $1",
      [leave!.id],
    );
    expect(audit).toHaveLength(1);
    // Approved leave blocks availability on every covered day.
    const windows = await queryLocal<{ n: string }>(
      `select count(*)::text as n from private.staff_working_windows(
         (select id from public.staff_profiles where display_name = 'Dr. Hamza Qureshi'), $1::date)`,
      [startsOn],
    );
    expect(windows[0]?.n).toBe('0');
    await managerContext.close();
  });

  test('AC-012-02: staff profiles are listed and edited on the roster page (owner)', async ({ page }) => {
    await openRoster(page, PERSONA.owner, 'Roster & shift management');
    const profiles = page.getByRole('region', { name: 'Staff profiles' });
    await expect(profiles).toContainText('Dr. Adeel Farooq');
    await expect(profiles).toContainText('Gulberg');
    await page.getByRole('button', { name: 'Edit Dr. Zara Haider' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit staff profile' });
    await expect(dialog.getByLabel('Employee name')).toHaveValue('Dr. Zara Haider');
    await dialog.getByLabel('Skills').fill('Teeth whitening, Scaling, Veneers');
    await axe(page);
    await dialog.getByRole('button', { name: 'Save profile' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('status')).toContainText('Staff profile saved');
    await expect(profiles.getByRole('row', { name: /Dr\. Zara Haider/ })).toContainText('Veneers');
  });

  test('cross-tenant: another business’s roster is not found', async ({ page }) => {
    await openWorkspace(page, PERSONA.auraOwner);
    await page.goto(PAGE);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  });
});
