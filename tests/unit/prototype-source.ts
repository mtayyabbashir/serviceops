import { readFileSync } from 'node:fs';
import vm from 'node:vm';

/** Reads a top-level object literal (e.g. `const NAV={...};`) from the prototype source, sandboxed. */
export function readPrototypeConstant<T>(name: string): T {
  const src = readFileSync('prototype/assets/app.js', 'utf8');
  const marker = `const ${name}={`;
  const start = src.indexOf(marker);
  if (start < 0) throw new Error(`${name} not found in prototype/assets/app.js`);
  const end = src.indexOf('\n};', start);
  const literal = src.slice(start + marker.length - 1, end + 2);
  return vm.runInNewContext(`(${literal})`, Object.create(null), { timeout: 1000 }) as T;
}
