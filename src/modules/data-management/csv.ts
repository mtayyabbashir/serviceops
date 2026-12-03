/** Strict bounded CSV parser. Quoted commas, escaped quotes, CRLF and UTF-8 BOM are supported. */
export function parseImportCsv(source: string) {
  if (source.length > 60000) throw new Error('CSV exceeds 60,000 characters.');
  const text = source.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let closed = false;
  const endField = () => {
    row.push(field);
    field = '';
    closed = false;
  };
  const endRow = () => {
    endField();
    if (row.some((v) => v.trim() !== '')) rows.push(row);
    row = [];
    if (rows.length > 51) throw new Error('Maximum 50 customer rows per batch.');
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else field += c;
      continue;
    }
    if (c === ',') {
      endField();
      continue;
    }
    if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow();
      continue;
    }
    if (closed) throw new Error('Unexpected character after quoted field.');
    if (c === '"') {
      if (field) throw new Error('Unexpected quote.');
      quoted = true;
      continue;
    }
    field += c;
  }
  if (quoted) throw new Error('Unclosed quoted field.');
  if (field || row.length || closed) endRow();
  const header = rows.shift()?.map((v) => v.trim().toLowerCase());
  if (!header || header.join(',') !== 'name,phone,email')
    throw new Error('Use exactly the header name,phone,email.');
  if (!rows.length || rows.some((r) => r.length !== 3))
    throw new Error('Each customer needs exactly three columns.');
  return rows.map((r) => ({ name: r[0]!, phone: r[1]!, email: r[2]! }));
}
