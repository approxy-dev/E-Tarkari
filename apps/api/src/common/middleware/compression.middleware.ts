import type { NextFunction, Request, Response } from 'express';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

/**
 * JSON response compression (overnight fix 11): catalog/feed
 * payloads are the API's largest and most repetitive, and Nepal
 * mobile data is the constraint. Brotli when the client offers it,
 * gzip otherwise, only for JSON/text bodies at or over the
 * threshold — small envelopes, binary uploads/downloads, already
 * encoded responses and event streams pass through untouched.
 * Caddy also encodes at the edge; it will not re-encode a response
 * that already carries Content-Encoding.
 */
export const COMPRESSION_THRESHOLD_BYTES = 1024;

const COMPRESSIBLE = /^(application\/json|text\/|application\/problem\+json)/;

export function compressionMiddleware() {
  return function handleCompression(
    request: Request,
    response: Response,
    next: NextFunction,
  ): void {
    const accept = String(request.headers?.['accept-encoding'] ?? '');
    const encoding = /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : null;
    if (encoding === null || request.method === 'HEAD') return next();

    const chunks: Buffer[] = [];
    let total = 0;
    let decided = false;
    const originalWrite = response.write.bind(response);
    const originalEnd = response.end.bind(response);

    const compressible = (): boolean => {
      if (response.headersSent) return false;
      if (response.getHeader('content-encoding')) return false;
      const type = String(response.getHeader('content-type') ?? '');
      if (!COMPRESSIBLE.test(type) || type.includes('text/event-stream')) return false;
      return true;
    };

    const flush = (final: Buffer | null): void => {
      const body = final === null ? Buffer.concat(chunks) : Buffer.concat([...chunks, final]);
      if (body.length >= COMPRESSION_THRESHOLD_BYTES && compressible()) {
        const compressed =
          encoding === 'br'
            ? brotliCompressSync(body, {
                params: { [constants.BROTLI_PARAM_QUALITY]: 5 },
              })
            : gzipSync(body, { level: 6 });
        if (compressed.length < body.length) {
          response.setHeader('Content-Encoding', encoding);
          response.setHeader('Content-Length', String(compressed.length));
          response.removeHeader('ETag');
          const vary = String(response.getHeader('Vary') ?? '');
          if (!/accept-encoding/i.test(vary)) {
            response.setHeader('Vary', vary ? `${vary}, Accept-Encoding` : 'Accept-Encoding');
          }
          originalEnd(compressed);
          return;
        }
      }
      originalEnd(body.length > 0 ? body : undefined);
    };

    response.write = ((chunk: unknown, ...args: unknown[]) => {
      if (!decided && !compressible()) {
        decided = true;
        // Not compressible: restore and pass through streaming.
        response.write = originalWrite;
        response.end = originalEnd;
        for (const buffered of chunks) originalWrite(buffered);
        return (originalWrite as (...a: unknown[]) => boolean)(chunk, ...args);
      }
      decided = true;
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      chunks.push(buffer);
      total += buffer.length;
      const callback = args.find((arg) => typeof arg === 'function') as (() => void) | undefined;
      callback?.();
      return true;
    }) as typeof response.write;

    response.end = ((chunk?: unknown, ...args: unknown[]) => {
      const callback = [chunk, ...args].find((arg) => typeof arg === 'function') as
        (() => void) | undefined;
      const final =
        chunk === undefined || typeof chunk === 'function'
          ? null
          : Buffer.isBuffer(chunk)
            ? chunk
            : Buffer.from(String(chunk));
      // If nothing was buffered and the body is small, keep the
      // original end (and its Content-Length/ETag) untouched.
      if (chunks.length === 0 && (final === null || final.length < COMPRESSION_THRESHOLD_BYTES)) {
        return (originalEnd as (...a: unknown[]) => Response)(chunk, ...args);
      }
      flush(final);
      callback?.();
      return response;
    }) as typeof response.end;

    void total;
    next();
  };
}
