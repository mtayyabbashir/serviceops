// Captures a visual baseline of the legacy prototype for regression comparison.
// Usage: node scripts/capture-baseline.mjs [outDir]
// Serves prototype/ on an ephemeral localhost port and screenshots key role/page combinations
// at desktop (1440x900) and mobile (390x844) sizes. Run inside the Playwright image for renderer-consistent output: pnpm baseline:capture:docker.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, normalize } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const root = resolve('prototype');
const out = resolve(process.argv[2] || 'docs/baseline/screenshots');
mkdirSync(out, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };

const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
  const file = join(root, path || 'index.html');
  if (!file.startsWith(root)) {
    res.writeHead(403).end();
    return;
  }
  try {
    res
      .writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' })
      .end(await readFile(file));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/index.html`;

// [role, page, tenantId]
const shots = [
  ['platform_admin', 'platform'],
  ['platform_admin', 'tenants'],
  ['business_admin', 'overview'],
  ['business_admin', 'calendar'],
  ['business_admin', 'appointments'],
  ['business_admin', 'frontdesk'],
  ['business_admin', 'customers'],
  ['business_admin', 'staff'],
  ['business_admin', 'roster'],
  ['business_admin', 'payments'],
  ['business_admin', 'settings'],
  ['business_admin', 'permissions'],
  ['business_admin', 'marketing'],
  ['business_admin', 'analytics'],
  ['receptionist', 'frontdesk'],
  ['service_provider', 'appointments'],
  ['cashier', 'payments'],
  ['mobile_booking_agent', 'quickbook'],
  ['customer', 'customer_home'],
  ['customer', 'customer_book'],
];
const manifest = [];
const browser = await chromium.launch();
for (const [label, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['mobile', { width: 390, height: 844 }],
]) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(url);
  await page.evaluate(() => {
    localStorage.clear();
    window.ServiceOpsDemo.reset();
  });
  for (const [role, pg] of shots) {
    if (
      label === 'mobile' &&
      !['overview', 'frontdesk', 'quickbook', 'customer_book', 'appointments'].includes(pg)
    )
      continue;
    await page.evaluate(
      ([r, p]) => {
        window.ServiceOpsDemo.switchRole(r, 't1');
        window.ServiceOpsDemo.navigate(p);
      },
      [role, pg],
    );
    await page.waitForTimeout(150);
    const name = `${label}-${role}-${pg}.png`;
    await page.screenshot({ path: join(out, name), fullPage: false });
    manifest.push({
      file: name,
      role,
      page: pg,
      viewport: label,
      h1: await page
        .locator('h1')
        .first()
        .innerText()
        .catch(() => ''),
    });
  }
  manifest.push({ viewport: label, pageErrors: errors });
  await page.close();
}
await browser.close();
server.close();
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`Captured ${manifest.filter((m) => m.file).length} screenshots to ${out}`);
