import { expect, type Page } from '@playwright/test';

/** Synthetic local personas (supabase/seed.sql); local-only password. */
export const PASSWORD = 'ServiceOps-local-1';
export const PERSONA = {
  owner: 'owner@elmwood.test',
  receptionist: 'reception@elmwood.test',
  provider: 'provider@elmwood.test',
  booking: 'booking@elmwood.test',
  suspended: 'suspended@elmwood.test',
  auraOwner: 'owner@aura.test',
  multi: 'multi@serviceops.test',
  manager: 'manager@elmwood.test',
  momentumOwner: 'owner@momentum.test',
} as const;

export async function signIn(page: Page, email: string, opts: { next?: string; password?: string } = {}) {
  await page.goto(opts.next ? `/login?next=${encodeURIComponent(opts.next)}` : '/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(opts.password ?? PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export async function openWorkspace(page: Page, email: string) {
  await signIn(page, email);
  await expect(page).toHaveURL(/\/app\/[a-z0-9-]+/);
}
