import type { NextFunction, Request, Response } from 'express';
import { gunzipSync, brotliDecompressSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { compressionMiddleware } from './compression.middleware.js';

function fake(acceptEncoding: string, contentType = 'application/json; charset=utf-8') {
  const headers = new Map<string, string>([['content-type', contentType]]);
  const state: { body: Buffer | null } = { body: null };
  const response = {
    headersSent: false,
    getHeader: (name: string) => headers.get(name.toLowerCase()),
    setHeader: (name: string, value: string) => headers.set(name.toLowerCase(), value),
    removeHeader: (name: string) => headers.delete(name.toLowerCase()),
    write: vi.fn(() => true),
    end: vi.fn((chunk?: Buffer) => {
      state.body = chunk ?? Buffer.alloc(0);
      return response;
    }),
  };
  const request = {
    method: 'GET',
    headers: { 'accept-encoding': acceptEncoding },
  } as unknown as Request;
  const next = vi.fn() as unknown as NextFunction;
  compressionMiddleware()(request, response as unknown as Response, next);
  return { response, headers, state, next };
}

const BIG_JSON = JSON.stringify({
  items: Array.from({ length: 100 }, (_, i) => ({ name: `Tomato ${i}`, price: '79.00' })),
});

describe('compressionMiddleware (fix 11)', () => {
  it('gzips large JSON and round-trips', () => {
    const { response, headers, state } = fake('gzip');
    (response.end as (chunk: string) => void)(BIG_JSON);
    expect(headers.get('content-encoding')).toBe('gzip');
    expect(state.body!.length).toBeLessThan(Buffer.byteLength(BIG_JSON) / 2);
    expect(gunzipSync(state.body!).toString()).toBe(BIG_JSON);
    expect(headers.get('vary')).toContain('Accept-Encoding');
  });

  it('prefers brotli when offered', () => {
    const { response, headers, state } = fake('gzip, deflate, br');
    (response.end as (chunk: string) => void)(BIG_JSON);
    expect(headers.get('content-encoding')).toBe('br');
    expect(brotliDecompressSync(state.body!).toString()).toBe(BIG_JSON);
  });

  it('leaves small bodies and binary content untouched', () => {
    const small = fake('gzip');
    (small.response.end as (chunk: string) => void)('{"ok":true}');
    expect(small.headers.get('content-encoding')).toBeUndefined();
    expect(small.state.body!.toString()).toBe('{"ok":true}');

    const binary = fake('gzip', 'image/webp');
    (binary.response.write as (chunk: Buffer) => void)(Buffer.alloc(4096, 7));
    (binary.response.end as () => void)();
    expect(binary.headers.get('content-encoding')).toBeUndefined();
  });

  it('does nothing without an accepted encoding', () => {
    const { response, headers, state, next } = fake('identity');
    expect(next).toHaveBeenCalled();
    (response.end as (chunk: string) => void)(BIG_JSON);
    expect(headers.get('content-encoding')).toBeUndefined();
    expect(state.body!.toString()).toBe(BIG_JSON);
  });
});
