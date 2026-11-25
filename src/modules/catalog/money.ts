/**
 * Rupee input ↔ paisa conversion for catalogue forms (BR-PY-07: money is integer paisa, never floats).
 * Pure functions: no framework imports, safe on client and server.
 */

/** Highest catalogue price: Rs 10,000,000 (D11-5), in paisa. Also the database limit. */
export const MAX_PRICE_PAISA = 1_000_000_000;

/**
 * Parses a rupee amount typed by a person ("2500", "2,500", "1,50,000", "2500.5", "Rs 2,500.50") into paisa.
 * At most two decimals; no negatives, exponents or other symbols. Returns null when invalid.
 * The string is parsed digit by digit, so there is no floating-point rounding.
 */
export function parseRupeesToPaisa(input: string): number | null {
  const text = input
    .trim()
    .replace(/^(rs\.?|pkr)\s*/i, '')
    .trim();
  // Separators only in their proper places: international (1,234,567) or South Asian lakh/crore
  // grouping (1,50,000 · 12,34,567 · 1,00,00,000). Anything else (1,2345 · 12,34) is refused.
  const match = /^(\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3}|\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const whole = match[1]!.replace(/,/g, '');
  const fraction = (match[2] ?? '').padEnd(2, '0');
  if (whole.length > 8) return null; // > Rs 99,999,999: beyond any valid price, avoid big numbers
  const paisa = Number(whole) * 100 + Number(fraction);
  return Number.isSafeInteger(paisa) ? paisa : null;
}

/** Paisa → the plain rupee text used to pre-fill an input ("2500", "2500.50"). */
export function paisaToRupeesInput(paisa: number | null | undefined): string {
  if (paisa === null || paisa === undefined) return '';
  const rupees = Math.trunc(paisa / 100);
  const rest = paisa % 100;
  return rest === 0 ? String(rupees) : `${rupees}.${String(rest).padStart(2, '0')}`;
}
