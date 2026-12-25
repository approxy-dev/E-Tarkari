import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../config/config.module.js';
import {
  MAIL_SEND_TIMEOUT_MS,
  MailService,
  maskEmail,
  parseFrom,
  renderOtpEmail,
} from './mail.service.js';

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

  it('parses EMAIL_FROM sender forms', () => {
    expect(parseFrom('E-Tarkari <approxydev@gmail.com>')).toEqual({
      name: 'E-Tarkari',
      email: 'approxydev@gmail.com',
    });
    expect(parseFrom('approxydev@gmail.com')).toEqual({ email: 'approxydev@gmail.com' });
    expect(parseFrom('not-an-address')).toBeNull();
  });

  it('sends via Brevo HTTPS when BREVO_API_KEY is set, SMTP untouched', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const mail = new MailService(
      config({ BREVO_API_KEY: 'brevo-key', EMAIL_FROM: 'E-Tarkari <approxydev@gmail.com>' }),
    );
    mail.setFetchForTest((async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return { ok: true, status: 201 } as Response;
    }) as never);
    const sendMail = vi.fn(async () => ({}));
    mail.setTransporterForTest({ sendMail } as never);
    await expect(
      mail.sendOtp({ email: 'u@example.com', code: '123456', purpose: 'login', language: 'en' }),
    ).resolves.toEqual({ sent: true });
    expect(sendMail).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.brevo.com/v3/smtp/email');
    expect((calls[0].init.headers as Record<string, string>)['api-key']).toBe('brevo-key');
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(calls[0].init.body as string);
    expect(body.sender).toEqual({ name: 'E-Tarkari', email: 'approxydev@gmail.com' });
    expect(body.to).toEqual([{ email: 'u@example.com' }]);
    expect(body.textContent).toContain('123456');
  });

  it('swallows Brevo HTTP failure and network timeout as provider outcome', async () => {
    const httpFail = new MailService(
      config({ BREVO_API_KEY: 'brevo-key', EMAIL_FROM: 'approxydev@gmail.com' }),
    );
    httpFail.setFetchForTest((async () => ({ ok: false, status: 401 }) as Response) as never);
    await expect(
      httpFail.sendOtp({
        email: 'u@example.com',
        code: '123456',
        purpose: 'login',
        language: 'en',
      }),
    ).resolves.toEqual({ sent: false, reason: 'provider' });

    const timedOut = new MailService(
      config({ BREVO_API_KEY: 'brevo-key', EMAIL_FROM: 'approxydev@gmail.com' }),
    );
    timedOut.setFetchForTest((async () => {
      throw new DOMException('timed out', 'TimeoutError');
    }) as never);
    await expect(
      timedOut.sendOtp({
        email: 'u@example.com',
        code: '123456',
        purpose: 'login',
        language: 'en',
      }),
    ).resolves.toEqual({ sent: false, reason: 'provider' });
  });

  it('refuses an xsmtpsib- SMTP key without calling Brevo (401 live 2026-12-25)', async () => {
    const mail = new MailService(
      config({ BREVO_API_KEY: 'xsmtpsib-example', EMAIL_FROM: 'approxydev@gmail.com' }),
    );
    const fetchFn = vi.fn(async () => ({ ok: true, status: 201 }) as Response);
    mail.setFetchForTest(fetchFn as never);
    await expect(
      mail.sendOtp({ email: 'u@example.com', code: '123456', purpose: 'signup', language: 'en' }),
    ).resolves.toEqual({ sent: false, reason: 'provider' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('caps a hung SMTP send at the mail timeout instead of hanging the request', async () => {
    expect(MAIL_SEND_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
    vi.useFakeTimers();
    try {
      const mail = new MailService(config());
      mail.setTransporterForTest({ sendMail: vi.fn(() => new Promise(() => {})) } as never);
      const pending = mail.sendOtp({
        email: 'u@example.com',
        code: '123456',
        purpose: 'login',
        language: 'en',
      });
      await vi.advanceTimersByTimeAsync(MAIL_SEND_TIMEOUT_MS);
      await expect(pending).resolves.toEqual({ sent: false, reason: 'provider' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses in production-like env without any mail provider', async () => {
    const mail = new MailService(config({ SMTP_USER: undefined, SMTP_PASS: undefined }));
    await expect(
      mail.sendOtp({ email: 'u@example.com', code: '123456', purpose: 'login', language: 'en' }),
    ).resolves.toEqual({ sent: false, reason: 'provider' });
  });
});
