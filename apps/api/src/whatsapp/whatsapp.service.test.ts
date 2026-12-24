import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../config/config.module.js';
import { WhatsAppService } from './whatsapp.service.js';

/**
 * WhatsApp OTP delivery against a mocked fetch: the exact Meta
 * template-message shape, the not-configured gate, and the rule
 * that failures are outcomes with stable log codes — never throws,
 * never the token or code in a log line.
 */

function configStub(overrides: Partial<Record<string, unknown>> = {}): AppConfig {
  return {
    WHATSAPP_PHONE_NUMBER_ID: '123456789012345',
    WHATSAPP_ACCESS_TOKEN: 'test-token-never-logged',
    WHATSAPP_OTP_TEMPLATE_NAME: 'etarkari_otp',
    WHATSAPP_OTP_TEMPLATE_LANG: 'en_US',
    ...overrides,
  } as unknown as AppConfig;
}

function fetchReturning(status: number, body: unknown) {
  return vi.fn(
    async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
  );
}

const INPUT = {
  phone: '+9779812345678',
  code: '123456',
  purpose: 'signup',
  language: 'en' as const,
};

describe('WhatsAppService', () => {
  it('is configured only when ID, token and template are all present', () => {
    expect(new WhatsAppService(configStub()).configured).toBe(true);
    for (const key of [
      'WHATSAPP_PHONE_NUMBER_ID',
      'WHATSAPP_ACCESS_TOKEN',
      'WHATSAPP_OTP_TEMPLATE_NAME',
    ]) {
      expect(new WhatsAppService(configStub({ [key]: undefined })).configured).toBe(false);
    }
    expect(
      new WhatsAppService(
        configStub({
          WHATSAPP_PHONE_NUMBER_ID: undefined,
          WHATSAPP_ACCESS_TOKEN: undefined,
          WHATSAPP_OTP_TEMPLATE_NAME: undefined,
        }),
      ).configured,
    ).toBe(false);
  });

  it('posts the template message with the code as the body parameter', async () => {
    const fetchFn = fetchReturning(200, { messages: [{ id: 'wamid.1' }] });
    const service = new WhatsAppService(configStub(), fetchFn as never);

    await expect(service.sendOtp(INPUT)).resolves.toEqual({ sent: true });

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://graph.facebook.com/v21.0/123456789012345/messages');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      authorization: 'Bearer test-token-never-logged',
      'content-type': 'application/json',
    });
    expect(JSON.parse(init.body as string)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      // Digits with country code, no '+'.
      to: '9779812345678',
      type: 'template',
      template: {
        name: 'etarkari_otp',
        language: { code: 'en_US' },
        components: [{ type: 'body', parameters: [{ type: 'text', text: '123456' }] }],
      },
    });
    // A timeout signal bounds the call (providerFetch).
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.redirect).toBe('manual');
  });

  it('honours the configured template language', async () => {
    const fetchFn = fetchReturning(200, {});
    const service = new WhatsAppService(
      configStub({ WHATSAPP_OTP_TEMPLATE_LANG: 'en' }),
      fetchFn as never,
    );
    await service.sendOtp(INPUT);
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string).template.language).toEqual({ code: 'en' });
  });

  it('returns a provider outcome on a Meta error, without throwing', async () => {
    const fetchFn = fetchReturning(400, {
      error: { code: 132001, message: 'template does not exist' },
    });
    const service = new WhatsAppService(configStub(), fetchFn as never);
    await expect(service.sendOtp(INPUT)).resolves.toEqual({
      sent: false,
      reason: 'provider',
    });
  });

  it('returns a provider outcome on transport failure / timeout', async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error('connect ETIMEDOUT https://graph.facebook.com/secret');
    });
    const service = new WhatsAppService(configStub(), fetchFn as never);
    await expect(service.sendOtp(INPUT)).resolves.toEqual({
      sent: false,
      reason: 'provider',
    });
  });

  it('does not call Meta when not configured', async () => {
    const fetchFn = fetchReturning(200, {});
    const service = new WhatsAppService(
      configStub({ WHATSAPP_ACCESS_TOKEN: undefined }),
      fetchFn as never,
    );
    await expect(service.sendOtp(INPUT)).resolves.toEqual({
      sent: false,
      reason: 'provider',
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
