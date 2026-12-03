'use client';
import { useState, useTransition, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { parseImportCsv } from '@/modules/data-management/csv';
import {
  importPreview,
  importCommit,
  saveRetention,
  previewRetention,
} from '@/modules/data-management/actions';
import { exportCustomersCsv } from '@/modules/customers/actions';

function download(name: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function ImportForm({ tenant }: { tenant: string }) {
  const [source, setSource] = useState('');
  const [preview, setPreview] = useState<{ row: number; status: string }[] | null>(null);
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  const key = useRef('');
  const router = useRouter();
  function reset(value: string) {
    setSource(value);
    setPreview(null);
    key.current = '';
    setMessage('');
  }
  return (
    <>
      <p>
        Upload a UTF-8 CSV or paste its contents. Maximum 50 rows per batch. Existing phone numbers and
        duplicate rows are refused; no marketing consent is imported.
      </p>
      <button
        type="button"
        className="btn"
        onClick={() => download('customer-import-template.csv', 'name,phone,email\r\n')}
      >
        Download template
      </button>
      <label>
        CSV file
        <input
          type="file"
          accept=".csv,text/csv"
          disabled={pending}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            if (f.size > 60000) {
              reset('');
              setMessage('File exceeds 60 KB.');
              return;
            }
            void f.text().then(reset, () => setMessage('Unable to read file.'));
          }}
        />
      </label>
      <label>
        CSV contents
        <textarea
          className="input"
          rows={8}
          maxLength={60000}
          disabled={pending}
          value={source}
          onChange={(e) => reset(e.target.value)}
        />
      </label>
      <button
        className="btn primary"
        disabled={pending || !source}
        onClick={() =>
          start(async () => {
            try {
              const r = await importPreview({ tenant, rows: parseImportCsv(source) });
              if (!r.ok) {
                setMessage(r.error);
                setPreview(null);
                return;
              }
              setPreview(r.rows);
              setMessage('Preview only; no data imported.');
            } catch (e) {
              setMessage(e instanceof Error ? e.message : 'Preview failed.');
            }
          })
        }
      >
        Validate batch
      </button>
      {preview ? (
        <>
          <p>
            {preview.filter((r) => r.status === 'ready').length} / {preview.length} rows ready
          </p>
          <table className="data-table">
            <thead>
              <tr>
                <th>Data row</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {preview.map((r) => (
                <tr key={r.row}>
                  <td>{r.row}</td>
                  <td>{r.status.replaceAll('_', ' ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <button
            className="btn primary"
            disabled={pending || preview.some((r) => r.status !== 'ready')}
            onClick={() => {
              if (!window.confirm('Import all validated customers?')) return;
              key.current ||= crypto.randomUUID();
              start(async () => {
                try {
                  const r = await importCommit({ tenant, key: key.current, rows: parseImportCsv(source) });
                  if (!r.ok) {
                    setMessage(r.error);
                    return;
                  }
                  reset('');
                  setMessage('Imported successfully. Batch ' + r.id);
                  router.refresh();
                } catch {
                  setMessage('Connection interrupted. Retry the same batch.');
                }
              });
            }}
          >
            Confirm import
          </button>
        </>
      ) : null}
      <p role="status">{message}</p>
    </>
  );
}
export function ExportForm({ tenant }: { tenant: string }) {
  const [archived, setArchived] = useState(false);
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  return (
    <>
      <label>
        <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Include
        archived customers
      </label>
      <button
        className="btn primary"
        disabled={pending}
        onClick={() =>
          start(async () => {
            try {
              const r = await exportCustomersCsv({ tenant, includeArchived: archived });
              if (!r.ok) {
                setMessage(r.error);
                return;
              }
              if (r.data.truncated) {
                setMessage(
                  'Export exceeds 10,000 rows; no partial file downloaded. Contact support for an approved migration.',
                );
                return;
              }
              download(r.data.filename, r.data.csv);
              setMessage('Downloaded ' + r.data.rows + ' rows.');
            } catch {
              setMessage('Export failed.');
            }
          })
        }
      >
        Export customer CSV
      </button>
      <p role="status">{message}</p>
    </>
  );
}
export function RetentionForm({
  tenant,
  days,
  version,
  canSave,
}: {
  tenant: string;
  days: number;
  version: number;
  canSave: boolean;
}) {
  const [value, setValue] = useState(days);
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <>
      <label>
        Inactive days
        <input
          type="number"
          className="input"
          min={90}
          max={3650}
          value={value}
          onChange={(e) => setValue(Number(e.target.value))}
        />
      </label>
      {canSave ? (
        <button
          className="btn primary"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await saveRetention({ tenant, days: value, version });
              setMessage(r.ok ? 'Policy saved.' : r.error);
              if (r.ok) router.refresh();
            })
          }
        >
          Save review policy
        </button>
      ) : null}
      <button
        className="btn"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await previewRetention(tenant);
            setMessage(
              r.ok
                ? r.data.configured
                  ? r.data.candidates + ' candidates for manual review. No records changed.'
                  : 'Save a review policy first.'
                : r.error,
            );
          })
        }
      >
        Count candidates
      </button>
      <p role="status">{message}</p>
    </>
  );
}
