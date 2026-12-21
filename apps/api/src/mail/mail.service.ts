import { Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { AppConfig } from '../config/config.module.js';

/**
 * Email OTP delivery over SMTP (Gmail app password in production:
 * smtp.gmail.com:587 STARTTLS, SMTP_USER/SMTP_PASS/SMTP_FROM from env,
 * never in code or chat). Failures return an outcome, never throw —
 * the OTP request endpoint must answer identically whether or not a
 * message left (anti-enumeration, same rule as SmsService).
 *
 * Without SMTP credentials (local dev only; production boot refuses
 * email verification without them) the code is logged masked-recipient
 * so the flow is testable, mirroring the console SMS provider.
 */
export type MailOutcome = { sent: true } | { sent: false; reason: 'provider' };

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  return `${local.slice(0, 1)}***@${domain}`;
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

@Injectable()
export class MailService {
  private readonly logger = new Logger('Mail');
  private transporter: Transporter | null = null;

  constructor(private readonly config: AppConfig) {}

  /** Test seam: inject a fake transporter. */
  setTransporterForTest(transporter: Transporter | null): void {
    this.transporter = transporter;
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
    });
    return this.transporter;
  }

  async sendOtp(input: {
    email: string;
    code: string;
    purpose: string;
    language: 'en' | 'ne';
  }): Promise<MailOutcome> {
    const minutes = Math.max(1, Math.round(this.config.OTP_TTL_SECONDS / 60));
    const { subject, text } = renderOtpEmail({ code: input.code, minutes }, input.language);
    const transport = this.transport();
    if (!transport) {
      if (this.config.isProductionLike) {
        this.logger.error('SMTP not configured; email OTP cannot be delivered');
        return { sent: false, reason: 'provider' };
      }
      this.logger.log(
        `[dev mail] OTP for ${maskEmail(input.email)} purpose=${input.purpose} code=${input.code}`,
      );
      return { sent: true };
    }
    try {
      await transport.sendMail({
        from: this.config.SMTP_FROM,
        to: input.email,
        subject,
        text,
      });
      return { sent: true };
    } catch {
      // No recipient, code or provider detail in the log line.
      this.logger.error(`Email OTP send failed for purpose=${input.purpose}: provider_error`);
      return { sent: false, reason: 'provider' };
    }
  }
}
