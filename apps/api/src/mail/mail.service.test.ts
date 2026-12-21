import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../config/config.module.js';
import { MailService, maskEmail, renderOtpEmail } from './mail.service.js';

function config(overrides: Record<string, unknown> = {}): AppConfig {
  return {
    OTP_TTL_SECONDS: 300,
    SMTP_HOST: 'smtp.gmail.com',
    SMTP_PORT: 587,
    SMTP_SECURE: false,
    SMTP_USER: 'approxydev@gmail.com',
    SMTP_PASS: 'app-password',
    SMTP_FROM: 'E-Tarkari <approxydev@gmail.com>',
    isProductionLike: true,
    ...overrides,
  } as unknown as AppConfig;
}

describe('MailService', () => {
  it('renders bilingual OTP emails with code and expiry', () => {
    expect(renderOtpEmail({ code: '123456', minutes: 5 }, 'en').text).toContain('123456');
    expect(renderOtpEmail({ code: '123456', minutes: 5 }, 'ne').text).toContain('123456');
  });

  it('masks email for logs', () => {
    expect(maskEmail('approxydev@gmail.com')).toBe('a***@gmail.com');
  });

  it('sends via injected transporter and swallows provider failure', async () => {
    const sendMail = vi.fn(async () => ({}));
    const mail = new MailService(config());
    mail.setTransporterForTest({ sendMail } as never);
    await expect(
      mail.sendOtp({ email: 'u@example.com', code: '123456', purpose: 'login', language: 'en' }),
    ).resolves.toEqual({ sent: true });
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'u@example.com', subject: expect.any(String) }),
    );

    const failing = new MailService(config());
    failing.setTransporterForTest({
      sendMail: vi.fn(async () => {
        throw new Error('smtp down');
      }),
    } as never);
    await expect(
      failing.sendOtp({ email: 'u@example.com', code: '123456', purpose: 'login', language: 'en' }),
    ).resolves.toEqual({ sent: false, reason: 'provider' });
  });

  it('refuses in production-like env without SMTP credentials', async () => {
    const mail = new MailService(config({ SMTP_USER: undefined, SMTP_PASS: undefined }));
    await expect(
      mail.sendOtp({ email: 'u@example.com', code: '123456', purpose: 'login', language: 'en' }),
    ).resolves.toEqual({ sent: false, reason: 'provider' });
  });
});
