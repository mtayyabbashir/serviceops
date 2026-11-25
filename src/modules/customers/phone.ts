/**
 * Pakistani phone numbers (BR-CU-02, D13-2). Pure functions, no framework imports.
 *
 * Stored form: E.164 `+92` followed by the 9–10 digit national number (no leading 0), e.g.
 * `+923001234567`. Accepted input: 0300-1234567, 0300 1234567, +92 300 1234567, 0092 300 1234567,
 * 92 300 1234567, +92 0300 1234567 and 3001234567. Foreign numbers are refused.
 * Mirrors `private.normalize_pk_phone` in the FEAT-013 migration; the database is the authority.
 */
export function normalizePkPhone(input: string): string | null {
  // Arabic-Indic and Extended Arabic-Indic digits → ASCII
  const raw = input
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  if (raw.length === 0 || raw.length > 30 || !/^\+?[0-9 ().-]+$/.test(raw)) return null;
  let digits = raw.replace(/\D/g, '');
  if (raw.startsWith('+')) {
    if (!digits.startsWith('92')) return null; // only Pakistani numbers
    digits = digits.slice(2);
  } else if (digits.startsWith('00')) {
    if (!digits.startsWith('0092')) return null;
    digits = digits.slice(4);
  } else if (digits.startsWith('92') && digits.length >= 11) {
    digits = digits.slice(2);
  }
  if (digits.startsWith('0')) digits = digits.slice(1);
  // mobiles: 3 + 9 digits; landlines: 9-10 digits not starting with 0 or 3
  return /^3[0-9]{9}$/.test(digits) || /^[124-9][0-9]{8,9}$/.test(digits) ? `+92${digits}` : null;
}

/** Local display form: mobiles as `0300 1234567`, other numbers as `042 35761234`-style `0` + digits. */
export function formatPkPhone(e164: string | null | undefined): string {
  if (!e164) return '—';
  const m = /^\+92([1-9][0-9]{8,9})$/.exec(e164);
  if (!m) return e164;
  const national = `0${m[1]}`;
  if (national.length === 11 && national.startsWith('03'))
    return `${national.slice(0, 4)} ${national.slice(4)}`;
  return national;
}

/** Same masking as `private.mask_pk_phone`: the first four digits only, `0300 *******`. */
export function maskPkPhone(e164: string | null | undefined): string {
  const m = /^\+92([0-9]{9,10})$/.exec(e164 ?? '');
  if (!m) return '—';
  const nsn = m[1]!;
  return `0${nsn.slice(0, 3)} ${'*'.repeat(nsn.length - 3)}`;
}

/**
 * Whether a minimal-search query can be sent (mirrors `public.search_customers`, review B1): a name
 * search needs at least two letters; a phone search needs the COMPLETE number (exact match only).
 */
export function searchQueryKind(query: string): 'name' | 'phone' | null {
  const q = query.trim();
  if (q.length === 0 || q.length > 60) return null;
  if (/\p{L}/u.test(q) && !/^[\s0-9+().\u0660-\u0669\u06F0-\u06F9-]*$/.test(q))
    return (q.match(/\p{L}/gu) ?? []).length >= 2 ? 'name' : null;
  return normalizePkPhone(q) ? 'phone' : null;
}

/**
 * Digits of a (partial) phone query in stored form without `+92`, for the directory's "contains"
 * filter: `0300 12` → `30012`, `+92 300` → `300`. Returns '' when there are fewer than 3 digits.
 */
export function phoneQueryDigits(query: string): string {
  const raw = query.trim();
  let digits = raw.replace(/\D/g, '');
  if (raw.startsWith('+') || digits.startsWith('00')) digits = digits.replace(/^(00)?92/, '');
  else if (digits.startsWith('92') && digits.length >= 12) digits = digits.slice(2);
  digits = digits.replace(/^0/, '');
  return digits.length >= 3 ? digits : '';
}
