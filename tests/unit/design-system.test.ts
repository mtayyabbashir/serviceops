import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ICON_PATHS } from '@/components/ui/icon-paths';

const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

describe('design system port (ADR-0001)', () => {
  it('prototype.css is a byte-for-byte copy of the approved prototype stylesheet', () => {
    expect(sha('src/styles/prototype.css')).toBe(sha('prototype/assets/styles.css'));
  });
  it('icon set matches the prototype ICON map (56 icons, regenerate with scripts/extract-icons.mjs)', () => {
    const src = readFileSync('prototype/assets/app.js', 'utf8');
    for (const [name, path] of Object.entries(ICON_PATHS)) expect(src).toContain(`${name}:'${path}'`);
    expect(Object.keys(ICON_PATHS)).toHaveLength(56);
  });
});
