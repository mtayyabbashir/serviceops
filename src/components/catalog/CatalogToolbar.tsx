'use client';
import { Icon } from '@/components/ui/Icon';
import { toCsv } from '@/modules/catalog/csv';

/** Prototype `toolbar()`: search box on the left, "Export CSV" on the right. */
export function CatalogToolbar({
  placeholder,
  label,
  query,
  onQuery,
  count,
  csv,
}: {
  placeholder: string;
  label: string;
  query: string;
  onQuery: (q: string) => void;
  count: number;
  csv: { filename: string; header: readonly string[]; rows: () => (readonly unknown[])[] };
}) {
  function exportCsv() {
    const blob = new Blob([toCsv(csv.header, csv.rows())], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = csv.filename;
    a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <div className="toolbar">
      <div className="toolbar-left">
        <Icon name="search" size={16} />
        <input
          className="input"
          type="search"
          placeholder={placeholder}
          aria-label={label}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          style={{ height: 35 }}
        />
        <span className="subtle small" aria-live="polite">
          {count} {count === 1 ? 'result' : 'results'}
        </span>
      </div>
      <div className="toolbar-right">
        <button type="button" className="btn sm" onClick={exportCsv} disabled={count === 0}>
          <Icon name="download" size={14} /> Export CSV
        </button>
      </div>
    </div>
  );
}
