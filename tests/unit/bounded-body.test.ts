import { describe, expect, it } from 'vitest';
import { decodeUtf8, readBoundedBody } from '@/lib/http/bounded-body';

function streamed(chunks: Uint8Array[], onCancel = () => {}) {
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i === chunks.length) controller.close();
      else controller.enqueue(chunks[i++]!);
    },
    cancel: onCancel,
  });
  return new Request('http://localhost/webhook', {
    method: 'POST',
    body,
    duplex: 'half',
  } as RequestInit);
}

describe('bounded webhook body reader', () => {
  it('preserves exact UTF-8 bytes and accepts the boundary', async () => {
    const bytes = new TextEncoder().encode('سلام');
    const result = await readBoundedBody(streamed([bytes.slice(0, 3), bytes.slice(3)]), bytes.length);
    expect(result).toEqual({ ok: true, bytes });
    expect(decodeUtf8(bytes)).toBe('سلام');
  });

  it('rejects an oversized declared body before reading', async () => {
    const request = new Request('http://localhost/webhook', {
      method: 'POST',
      headers: { 'content-length': '11' },
      body: 'x',
    });
    expect(await readBoundedBody(request, 10)).toEqual({ ok: false, status: 413 });
    expect(request.bodyUsed).toBe(false);
  });

  it('rejects oversized streaming input without trusting a length header', async () => {
    let cancelled = false;
    const request = streamed([new Uint8Array(6), new Uint8Array(5), new Uint8Array(6)], () => {
      cancelled = true;
    });
    expect(await readBoundedBody(request, 10)).toEqual({ ok: false, status: 413 });
    expect(cancelled).toBe(true);
  });

  it('rejects invalid length declarations and malformed UTF-8', async () => {
    const request = new Request('http://localhost/webhook', {
      method: 'POST',
      headers: { 'content-length': '-1' },
      body: 'x',
    });
    expect(await readBoundedBody(request, 10)).toEqual({ ok: false, status: 400 });
    expect(decodeUtf8(new Uint8Array([0xc3, 0x28]))).toBeNull();
  });

  it('handles empty and interrupted bodies without an unhandled error', async () => {
    expect(await readBoundedBody(new Request('http://localhost/webhook'), 10)).toEqual({
      ok: true,
      bytes: new Uint8Array(),
    });
    const body = new ReadableStream({
      start(controller) {
        controller.error(new Error('interrupted'));
      },
    });
    const request = new Request('http://localhost/webhook', {
      method: 'POST',
      body,
      duplex: 'half',
    } as RequestInit);
    expect(await readBoundedBody(request, 10)).toEqual({ ok: false, status: 400 });
  });
});
