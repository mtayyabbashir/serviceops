/** Read at most maxBytes from a request, even without a Content-Length header. */
export type BoundedBody = { ok: true; bytes: Uint8Array } | { ok: false; status: 400 | 413 };

export async function readBoundedBody(request: Request, maxBytes: number): Promise<BoundedBody> {
  const declared = request.headers.get('content-length');
  if (declared !== null) {
    if (!/^\d+$/.test(declared)) return { ok: false, status: 400 };
    if (Number(declared) > maxBytes) return { ok: false, status: 413 };
  }
  if (!request.body) return { ok: true, bytes: new Uint8Array() };
  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (total + value.byteLength > maxBytes) {
        // Stop consuming immediately; never retain an oversized payload.
        void reader.cancel().catch(() => undefined);
        return { ok: false, status: 413 };
      }
      bytes.set(value, total);
      total += value.byteLength;
    }
    return { ok: true, bytes: bytes.subarray(0, total) };
  } catch {
    return { ok: false, status: 400 };
  } finally {
    reader.releaseLock();
  }
}

export function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}
