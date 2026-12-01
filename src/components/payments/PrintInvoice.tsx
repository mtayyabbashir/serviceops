'use client';

export function PrintInvoice() {
  return (
    <button className="btn primary no-print" type="button" onClick={() => window.print()}>
      Print / save PDF
    </button>
  );
}
