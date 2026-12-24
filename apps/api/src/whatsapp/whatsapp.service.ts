import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  PROVIDER_FETCH,
  parseProviderJson,
  providerFetch,
  type ProviderFetch,
} from '../common/provider-http.js';
// Value import: injected class, decorator metadata (ADR 0002).
import { AppConfig } from '../config/config.module.js';

/**
 * WhatsApp OTP delivery over the Meta WhatsApp Business Cloud API.
 *
 * A phone identifier is verified by sending the code as an approved
 * authentication template message:
 *
 *   POST https://graph.facebook.com/v21.0/{phone-number-id}/messages
 *   Authorization: Bearer {access-token}
 *   { messaging_product: 'whatsapp', recipient_type: 'individual',
 *     to: '<digits, no +>', type: 'template',
 *     template: { name, language: { code },
 *                 components: [{ type: 'body',
 *                                parameters: [{ type: 'text', text: code }] }] } }
 *
 * The template's single body variable is the code (Boss's setup
 * steps, including the Meta Business / permanent-token / template
 * approval walkthrough, are docs/whatsapp-otp.md).
 *
 * Configuration is all-or-nothing: `WHATSAPP_PHONE_NUMBER_ID`,
 * `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_OTP_TEMPLATE_NAME` (language
 * defaults to `en_US`). Absent entirely, the channel is simply not
 * available and the API boots and serves email OTP; partially set,
 * config validation refuses the boot naming each missing variable,
 * so a half-pasted Render env cannot silently disable phone login.
 *
 * Failures return an outcome, never throw — the OTP request endpoint
 * must answer identically whether or not a message left
 * (anti-enumeration, the same rule as SmsService/MailService). The
 * access token and the code are never logged; provider error bodies
 * are read only for Meta's numeric error code, never echoed (they
 * can carry the recipient number).
 */

export type WhatsAppOutcome = { sent: true } | { sent: false; reason: 'provider' };

/** Graph API version the template-message contract above is pinned to. */
export const WHATSAPP_GRAPH_VERSION = 'v21.0';

@Injectable()
export class WhatsAppService {
  private readonly logger = new Logger('WhatsApp');
  private readonly fetchFn: ProviderFetch;

  constructor(
    private readonly config: AppConfig,
    @Optional() @Inject(PROVIDER_FETCH) fetchFn?: ProviderFetch,
  ) {
    this.fetchFn = fetchFn ?? fetch;
  }

  /** True only when every required WhatsApp variable is present. */
  get configured(): boolean {
    return Boolean(
      this.config.WHATSAPP_PHONE_NUMBER_ID &&
      this.config.WHATSAPP_ACCESS_TOKEN &&
      this.config.WHATSAPP_OTP_TEMPLATE_NAME,
    );
  }

  async sendOtp(input: {
    phone: string;
    code: string;
    purpose: string;
    language: 'en' | 'ne';
  }): Promise<WhatsAppOutcome> {
    const phoneNumberId = this.config.WHATSAPP_PHONE_NUMBER_ID;
    const accessToken = this.config.WHATSAPP_ACCESS_TOKEN;
    const templateName = this.config.WHATSAPP_OTP_TEMPLATE_NAME;
    if (!phoneNumberId || !accessToken || !templateName) {
      // OtpService gates on `configured` before issuing a code, so
      // reaching here unconfigured is a wiring bug, not a user state.
      this.logger.error('WhatsApp OTP send attempted while not configured');
      return { sent: false, reason: 'provider' };
    }

    // Meta wants the recipient as digits with country code, no '+'.
    const to = input.phone.replace(/[^0-9]/g, '');
    const body = JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'template',
      template: {
        name: templateName,
        language: { code: this.config.WHATSAPP_OTP_TEMPLATE_LANG },
        components: [
          {
            type: 'body',
            parameters: [{ type: 'text', text: input.code }],
          },
        ],
      },
    });

    let status: number;
    let text: string;
    try {
      ({ status, text } = await providerFetch(
        this.fetchFn,
        `https://graph.facebook.com/${WHATSAPP_GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${accessToken}`,
            'content-type': 'application/json',
          },
          body,
        },
      ));
    } catch {
      // Transport failure / timeout (providerFetch bounds it at
      // 10 s). The error's cause chain can carry the URL; log a
      // stable code only — never the token, code or number.
      this.logger.error(`WhatsApp OTP send failed for purpose=${input.purpose}: transport_error`);
      return { sent: false, reason: 'provider' };
    }

    if (status >= 200 && status < 300) return { sent: true };

    // Meta error bodies carry a numeric code (e.g. 132001 template
    // does not exist, 190 token expired). The code is safe and
    // actionable in a log; the message text is not echoed.
    const payload = parseProviderJson(text);
    const error =
      payload !== null && typeof payload.error === 'object' && payload.error !== null
        ? (payload.error as Record<string, unknown>)
        : null;
    const metaCode = error !== null && typeof error.code === 'number' ? error.code : null;
    this.logger.error(
      `WhatsApp OTP send failed for purpose=${input.purpose}: ` +
        (metaCode !== null ? `meta_error_${metaCode}` : `http_${status}`),
    );
    return { sent: false, reason: 'provider' };
  }
}
