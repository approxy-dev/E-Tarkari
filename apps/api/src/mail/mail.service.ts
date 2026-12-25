import { Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { AppConfig } from '../config/config.module.js';

/**
 * Email OTP delivery. Two providers, chosen by config:
 *
 * 1. Brevo transactional API over HTTPS (primary when
 *    BREVO_API_KEY is set). Render's free tier blocks outbound SMTP
 *    ports, so Gmail SMTP there hangs ~120s and no OTP ever leaves;
 *    HTTPS is unaffected. Sender (EMAIL_FROM, else SMTP_FROM) must
 *    be a verified sender in the Brevo account.
 * 2. SMTP (Gmail app password) as the fallback for hosts that allow
 *    SMTP: local dev, a future VPS.
 *
 * Every send is hard-capped at MAIL_SEND_TIMEOUT_MS: a blocked port
 * or a hung provider must fail fast, never hold the OTP request
 * open. Failures return an outcome, never throw — the OTP request
 * endpoint must answer identically whether or not a message left
 * (anti-enumeration, same rule as SmsService).
 *
 * With neither provider configured (local dev only; production boot
 * refuses email verification without one) the code is logged
 * masked-recipient so the flow is testable, mirroring the console
 * SMS provider.
 */
export type MailOutcome = { sent: true } | { sent: false; reason: 'provider' };

/** Hard cap for one mail send, either provider. Never hang a request. */
export const MAIL_SEND_TIMEOUT_MS = 8_000;

const BREVO_SEND_URL = 'https://api.brevo.com/v3/smtp/email';

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  return `${local.slice(0, 1)}***@${domain}`;
}

/** `E-Tarkari <a@b.com>` -> { name, email }; bare address -> email only. */
export function parseFrom(from: string): { name?: string; email: string } | null {
  const angled = from.match(/^\s*(.*?)\s*<\s*([^<>\s]+@[^<>\s]+)\s*>\s*$/);
  if (angled?.[2]) {
    const name = (angled[1] ?? '').replace(/^"|"$/g, '').trim();
    return name ? { name, email: angled[2] } : { email: angled[2] };
  }
  const bare = from.trim();
  return /^[^\s<>@]+@[^\s<>@]+$/.test(bare) ? { email: bare } : null;
}

export function renderOtpEmail(
  input: { code: string; minutes: number },
  language: 'en' | 'ne',
): { subject: string; text: string } {
  if (language === 'ne') {
    return {
      subject: 'E-Tarkari प्रमाणीकरण कोड',
      text:
        `तपाईंको E-Tarkari कोड ${input.code} हो। ` +
        `यो ${input.minutes} मिनेटसम्म मान्य छ। यो कोड कसैसँग साझा नगर्नुहोस्।`,
    };
  }
  return {
    subject: 'Your E-Tarkari verification code',
    text:
      `Your E-Tarkari code is ${input.code}. ` +
      `It is valid for ${input.minutes} minutes. Do not share this code with anyone.`,
  };
}

type FetchFn = typeof fetch;

@Injectable()
export class MailService {
  private readonly logger = new Logger('Mail');
  private transporter: Transporter | null = null;
  private fetchFn: FetchFn = fetch;

  constructor(private readonly config: AppConfig) {}

  /** Test seam: inject a fake transporter. */
  setTransporterForTest(transporter: Transporter | null): void {
    this.transporter = transporter;
  }

  /** Test seam: inject a fake fetch for the Brevo HTTPS call. */
  setFetchForTest(fetchFn: FetchFn): void {
    this.fetchFn = fetchFn;
  }

  private from(): string | undefined {
    return this.config.EMAIL_FROM ?? this.config.SMTP_FROM;
  }

  private transport(): Transporter | null {
    if (this.transporter) return this.transporter;
    const { SMTP_USER, SMTP_PASS } = this.config;
    if (!SMTP_USER || !SMTP_PASS) return null;
    this.transporter = createTransport({
      host: this.config.SMTP_HOST,
      port: this.config.SMTP_PORT,
      secure: this.config.SMTP_SECURE,
      requireTLS: !this.config.SMTP_SECURE,
      auth: { user: SMTP_USER, pass: SMTP_PASS },
      // Fail fast on a blocked/hung SMTP port instead of nodemailer's
      // ~2-minute defaults (the Render-free hang this replaces).
      connectionTimeout: 5_000,
      greetingTimeout: 5_000,
      socketTimeout: MAIL_SEND_TIMEOUT_MS,
    });
    return this.transporter;
  }

  private async sendViaBrevo(input: {
    email: string;
    subject: string;
    text: string;
    purpose: string;
  }): Promise<MailOutcome> {
    // Brevo issues two look-alike keys: API keys (xkeysib-, for this
    // HTTPS call) and SMTP keys (xsmtpsib-, relay only). An SMTP key
    // here gets a bare 401 "Key not found" and no email leaves —
    // verified live 2026-12-25. Name it in the log instead of
    // leaving the next operator to guess; boot is not refused, so a
    // wrong paste degrades OTP only, never the whole API.
    if ((this.config.BREVO_API_KEY as string).startsWith('xsmtpsib-')) {
      this.logger.error(
        `Email OTP send failed for purpose=${input.purpose}: provider_error ` +
          'brevo_key_is_smtp_key (BREVO_API_KEY must be an xkeysib- API key ' +
          'from Brevo SMTP & API -> API Keys, not an xsmtpsib- SMTP key)',
      );
      return { sent: false, reason: 'provider' };
    }
    const from = this.from();
    const sender = from ? parseFrom(from) : null;
    if (!sender) {
      this.logger.error(
        `Email OTP send failed for purpose=${input.purpose}: provider_error sender_not_configured`,
      );
      return { sent: false, reason: 'provider' };
    }
    try {
      const response = await this.fetchFn(BREVO_SEND_URL, {
        method: 'POST',
        headers: {
          'api-key': this.config.BREVO_API_KEY as string,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          sender,
          to: [{ email: input.email }],
          subject: input.subject,
          textContent: input.text,
        }),
        signal: AbortSignal.timeout(MAIL_SEND_TIMEOUT_MS),
      });
      if (!response.ok) {
        // Status only: the body can echo the recipient address.
        this.logger.error(
          `Email OTP send failed for purpose=${input.purpose}: provider_error brevo_status=${response.status}`,
        );
        return { sent: false, reason: 'provider' };
      }
      return { sent: true };
    } catch {
      // Timeout (AbortSignal) or network failure. No recipient, code
      // or provider detail in the log line.
      this.logger.error(`Email OTP send failed for purpose=${input.purpose}: provider_error`);
      return { sent: false, reason: 'provider' };
    }
  }

  async sendOtp(input: {
    email: string;
    code: string;
    purpose: string;
    language: 'en' | 'ne';
  }): Promise<MailOutcome> {
    const minutes = Math.max(1, Math.round(this.config.OTP_TTL_SECONDS / 60));
    const { subject, text } = renderOtpEmail({ code: input.code, minutes }, input.language);
    if (this.config.BREVO_API_KEY) {
      return this.sendViaBrevo({ email: input.email, subject, text, purpose: input.purpose });
    }
    const transport = this.transport();
    if (!transport) {
      if (this.config.isProductionLike) {
        this.logger.error('No mail provider configured; email OTP cannot be delivered');
        return { sent: false, reason: 'provider' };
      }
      this.logger.log(
        `[dev mail] OTP for ${maskEmail(input.email)} purpose=${input.purpose} code=${input.code}`,
      );
      return { sent: true };
    }
    try {
      // Race as well as the transporter timeouts: even a provider
      // that ignores its own socket timeout cannot hold the OTP
      // request past MAIL_SEND_TIMEOUT_MS.
      await Promise.race([
        transport.sendMail({ from: this.from(), to: input.email, subject, text }),
        new Promise<never>((_, reject) => {
          const timer = setTimeout(
            () => reject(new Error('mail send timeout')),
            MAIL_SEND_TIMEOUT_MS,
          );
          timer.unref?.();
        }),
      ]);
      return { sent: true };
    } catch {
      this.logger.error(`Email OTP send failed for purpose=${input.purpose}: provider_error`);
      return { sent: false, reason: 'provider' };
    }
  }
}
