// Compares shared shell regions of the new app against the prototype baseline (AC-001-06).
// Usage: node scripts/compare-baseline.mjs [maxRatio=0.02]
// Writes diff images to test-results/baseline-diff/ and exits non-zero if a region exceeds maxRatio.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

const maxRatio = Number(process.argv[2] ?? 0.02);
const prototypePng = PNG.sync.read(
  readFileSync('docs/baseline/screenshots/desktop-business_admin-overview.png'),
);
// Fresh render from the current build (written by tests/e2e/shell.spec.ts), not the committed snapshot.
const freshPath = 'test-results/fresh/overview-desktop.png';
if (!existsSync(freshPath)) {
  console.error(`Missing ${freshPath}: run the e2e suite (pnpm test:e2e or pnpm test:e2e:docker) first.`);
  process.exit(2);
}
const appPng = PNG.sync.read(readFileSync(freshPath));
const regions = {
  // Stable original logo and workspace tile; expanded navigation is verified by integrated snapshots.
  sidebarHeader: { x: 0, y: 0, w: 252, h: 178 },
  // Top bar: same shell, excluding dynamic notification count via screenshot-only style.
  topbar: { x: 252, y: 0, w: 1188, h: 73 },
};

function crop(png, { x, y, w, h }) {
  const out = new PNG({ width: w, height: h });
  PNG.bitblt(png, out, x, y, w, h, 0, 0);
  return out;
}

mkdirSync('test-results/baseline-diff', { recursive: true });
let failed = false;
for (const [name, r] of Object.entries(regions)) {
  const a = crop(prototypePng, r);
  const b = crop(appPng, r);
  const diff = new PNG({ width: r.w, height: r.h });
  const pixels = pixelmatch(a.data, b.data, diff.data, r.w, r.h, { threshold: 0.1 });
  const ratio = pixels / (r.w * r.h);
  writeFileSync(`test-results/baseline-diff/${name}.png`, PNG.sync.write(diff));
  const ok = ratio <= maxRatio;
  failed ||= !ok;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${pixels} differing pixels (${(ratio * 100).toFixed(3)}%)`);
}
process.exit(failed ? 1 : 0);
