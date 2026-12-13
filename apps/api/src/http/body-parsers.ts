import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request } from 'express';

/**
 * The body parsers, in one place so production (`main.ts`) and
 * the e2e harness run exactly the same ones.
 *
 * A 100 KB limit on both: every JSON/form endpoint accepts small
 * documents, and without a limit one client can allocate memory
 * faster than the event loop frees it. Nest's default parser is
 * replaced rather than layered, so there is exactly one parser
 * and one limit in effect.
 *
 * The raw-upload route, `PUT /me/uploads/:id/content` (T3.02),
 * needs no parser and gets none: image/pdf content types match
 * neither parser, so the request stream reaches the handler
 * untouched and is streamed to storage under the grant's
 * declared-size cap. Registering a raw parser here with a larger
 * limit would buffer whole files in memory and apply to every
 * route; the per-grant cap in the storage adapter is the right
 * bound.
 *
 * The payment webhook (T5.03) is the opposite case: provider
 * signature schemes sign the **raw bytes**, and a parsed-then-
 * re-serialised body is not byte-identical. Nest's supported
 * mechanism is creating the application with `{ rawBody: true }`,
 * which preserves the exact buffer on `req.rawBody` for every
 * parsed body (its parser options deliberately reserve the
 * `verify` hook for this). Keeping a second copy of every
 * credential-bearing request alive for the whole request would
 * widen the blast radius for no reader, so the middleware below
 * drops `rawBody` immediately after parsing on every path except
 * the webhook — the copy exists only during parsing, bounded by
 * the 100 KB limit, and only the signature-verifying route ever
 * sees it. Callers must create the app with `rawBody: true`
 * (main.ts and the webhook e2e do); without it the webhook
 * receives empty raw bytes and the adapter must refuse rather
 * than guess.
 */
const WEBHOOK_PATH = /(^|\/)webhooks\/payments\//;

export function configureBodyParsers(app: NestExpressApplication): void {
  app.useBodyParser('json', { limit: '100kb' });
  app.useBodyParser('urlencoded', { limit: '100kb', extended: false });
  app.use((req: Request, _res: unknown, next: () => void) => {
    if (!WEBHOOK_PATH.test(req.url)) {
      delete (req as Request & { rawBody?: Buffer }).rawBody;
    }
    next();
  });
}
