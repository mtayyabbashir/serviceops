/**
 * Mirrors `private.normalize_role_name` (FEAT-004 review m1): collapses whitespace including Unicode
 * spaces, and returns null when the name contains control or invisible formatting characters.
 */
const INVISIBLE = new RegExp(
  '[\\u0000-\\u001f\\u007f-\\u009f\\u00ad\\u061c\\u180e\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u206f\\ufeff]',
);
const SPACES = new RegExp('[\\s\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]+', 'g');

export function normalizeRoleName(name: string): string | null {
  if (INVISIBLE.test(name)) return null;
  return name.replace(SPACES, ' ').trim();
}
