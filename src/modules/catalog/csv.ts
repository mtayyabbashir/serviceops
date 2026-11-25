/** CSV export of the visible catalogue rows (prototype "Export CSV"). Pure; no framework imports. */

/**
 * Quotes a cell and neutralises spreadsheet formulas (CSV injection, OWASP): values starting with
 * = + - @ tab or carriage return are prefixed with an apostrophe.
 */
export function csvCell(value: string | number | boolean | null | undefined): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function toCsv(header: readonly string[], rows: readonly (readonly unknown[])[]): string {
  return [header, ...rows]
    .map((r) => r.map((c) => csvCell(c as string | number | boolean | null | undefined)).join(','))
    .join('\r\n');
}
