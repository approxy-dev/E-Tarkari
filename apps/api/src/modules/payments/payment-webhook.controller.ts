import { Controller, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { clientIp } from '../../common/util/ip.js';
// Value import: injected class, decorator metadata (ADR 0002).
import { PaymentWebhookService, type WebhookAck } from './payment-webhook.service.js';

/**
 * `POST /webhooks/payments/:provider` (T5.03).
 *
 * Public because the caller is the payment provider, which has
 * no session — the adapter's signature verification is the
 * authentication, and it runs before any state is read. There is
 * deliberately no `CsrfGuard`: there is no cookie to forge, and
 * the signature is a stronger gate than the CSRF header. Rate
 * limited per IP at the global bound (see `paymentWebhooks`).
 *
 * The handler hands the service the **raw body bytes** the
 * parsers preserved for this path (`http/body-parsers.ts`) —
 * signature schemes sign bytes, not parsed objects — beside the
 * parsed body and headers. A body no parser recognised arrives
 * with empty raw bytes, and the adapter must refuse rather than
 * guess. The stub adapters refuse `NOT_IMPLEMENTED` (501) until
 * T11.05; an unknown provider name is 404.
 */
@Controller('webhooks/payments')
@Public()
export class PaymentWebhookController {
  constructor(private readonly webhook: PaymentWebhookService) {}

  @Post(':provider')
  // An acknowledgement, not a creation: providers and retries
  // read 200 as "judged, stop sending".
  @HttpCode(200)
  @RateLimit(RATE_LIMITS.paymentWebhooks)
  handle(@Param('provider') provider: string, @Req() request: Request): Promise<WebhookAck> {
    const rawBody = (request as Request & { rawBody?: Buffer }).rawBody;
    return this.webhook.handle(
      provider,
      {
        rawBody: rawBody ?? Buffer.alloc(0),
        body: request.body as unknown,
        headers: request.headers,
      },
      { ip: clientIp(request) },
    );
  }
}
