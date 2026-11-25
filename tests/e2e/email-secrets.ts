/**
 * LOCAL-ONLY values the Playwright web server is started with (playwright.config.ts) so the email
 * routes can be exercised end to end. They protect nothing outside a local test run.
 */
export const E2E_CRON_SECRET = 'local-e2e-cron-secret-not-a-real-secret';
export const E2E_WEBHOOK_SECRET = `whsec_${Buffer.from('local-e2e-webhook-key-not-real').toString('base64')}`;
