import { Controller, Get, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { clientIp } from '../../common/util/ip.js';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { AppConfig } from '../../config/config.module.js';
import { esewaHandoffCsp, renderEsewaHandoffHtml } from './esewa-handoff.js';
import { PaymentWebhookService, type WebhookAck } from './payment-webhook.service.js';

/**
 * Provider callbacks (T5.03 webhook, T11.05 browser returns).
 *
 * `POST /webhooks/payments/:provider` is the server-to-server
 * shape: public because the caller is the payment provider,
 * which has no session — the adapter's verification is the
 * authentication, and it runs before any state is read. There
 * is deliberately no `CsrfGuard`: there is no cookie to forge,
 * and the signature/lookup is a stronger gate than the CSRF
 * header. Rate limited per IP at the global bound (see
 * `paymentWebhooks`). The handler hands the service the **raw
 * body bytes** the parsers preserved for this path
 * (`http/body-parsers.ts`) beside the parsed body and headers.
 *
 * `GET /webhooks/payments/:provider/return` is where the
 * customer's browser lands after paying: eSewa's `success_url`
 * (with `?data=<base64>`) and Khalti's `return_url` (with
 * unsigned query parameters the adapter confirms by lookup).
 * It judges through the same service, then answers the JSON
 * acknowledgement — or, when `PAYMENT_RETURN_REDIRECT_URL` is
 * configured, a 302 to the storefront landing page carrying
 * only `paymentId` and `outcome`. A judgement error (bad
 * signature, amount mismatch, still-pending status) answers
 * the error envelope, never a redirect that could be mistaken
 * for success.
 *
 * `GET /webhooks/payments/esewa/return/failure` is eSewa's
 * `failure_url`. It carries no documented signed payload and
 * names no payment, so it judges nothing: the attempt stays
 * `pending` until superseded or a verified callback decides
 * it. It only lands the customer.
 *
 * `GET /webhooks/payments/esewa/handoff` (T11.06) serves the
 * auto-submit form page for clients that can only open URLs
 * (mobile): the caller presents the initiation form's signature,
 * the service re-derives the form from the stored pending
 * payment, and this handler renders it (`esewa-handoff.ts`) with
 * no-store/no-referrer headers — the signature in the URL must
 * neither be cached nor leak to eSewa as a referrer.
 */
@Controller('webhooks/payments')
@Public()
export class PaymentWebhookController {
  constructor(
    private readonly webhook: PaymentWebhookService,
    private readonly config: AppConfig,
  ) {}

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

  @Get(':provider/return')
  @RateLimit(RATE_LIMITS.paymentWebhooks)
  async handleReturn(
    @Param('provider') provider: string,
    @Query() query: Record<string, unknown>,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const ack = await this.webhook.handle(
      provider,
      { rawBody: Buffer.alloc(0), body: query, headers: request.headers },
      { ip: clientIp(request) },
    );
    this.land(response, ack);
  }

  @Get('esewa/handoff')
  @RateLimit(RATE_LIMITS.paymentWebhooks)
  async handleEsewaHandoff(
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const paymentId = typeof query.paymentId === 'string' ? query.paymentId : '';
    const signature = typeof query.signature === 'string' ? query.signature : '';
    const redirect = await this.webhook.esewaHandoff(paymentId, signature);
    response
      .status(200)
      .set({
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        'content-security-policy': esewaHandoffCsp(redirect.url),
        'x-content-type-options': 'nosniff',
      })
      .send(renderEsewaHandoffHtml(redirect));
  }

  @Get('esewa/return/failure')
  @RateLimit(RATE_LIMITS.paymentWebhooks)
  handleEsewaFailure(@Res() response: Response): void {
    this.land(response, null);
  }

  /** JSON ack, or the configured storefront landing redirect. */
  private land(response: Response, ack: WebhookAck | null): void {
    const landing = this.config.PAYMENT_RETURN_REDIRECT_URL;
    if (!landing) {
      response.status(200).json(ack ?? { received: true, outcome: 'failed', paymentId: null });
      return;
    }
    const url = new URL(landing);
    url.searchParams.set('outcome', ack?.outcome ?? 'failed');
    if (ack) url.searchParams.set('paymentId', ack.paymentId);
    response.redirect(302, url.toString());
  }
}
