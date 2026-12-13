import { describe, expect, it, vi } from 'vitest';
import { ConsoleSmsProvider, maskPhone } from './console-sms.provider.js';

describe('maskPhone', () => {
  it('hides the middle digits and keeps the country code and last four', () => {
    expect(maskPhone('+9779812345678')).toBe('+977******5678');
  });

  it('never returns the full number', () => {
    for (const phone of ['+9779812345678', '+9779800000001', '+9771234567890']) {
      const masked = maskPhone(phone);
      expect(masked).not.toBe(phone);
      expect(masked.replace(/\D/g, '')).not.toBe(phone.replace(/\D/g, ''));
    }
  });

  it('masks a short number completely rather than revealing it', () => {
    // `+977` alone, or anything shorter than 5 digits, cannot be masked to four
    // visible and still hide anything.
    expect(maskPhone('+977')).toBe('***');
    expect(maskPhone('977')).toBe('***');
    expect(maskPhone('12')).toBe('**');
    expect(maskPhone('1234')).toBe('****');
    expect(maskPhone('12345')).toBe('*****');
  });

  it('ignores separators in the input', () => {
    expect(maskPhone('+977 98-1234-5678')).toBe('+977******5678');
  });
});

describe('ConsoleSmsProvider', () => {
  const message = {
    to: '+9779812345678',
    body: 'Your E-Tarkari code is 123456. Valid for 5 minutes. Do not share it.',
    purpose: 'login' as const,
    language: 'en' as const,
  };

  it('accepts a message and records it in the outbox', async () => {
    const provider = new ConsoleSmsProvider();
    const result = await provider.send(message);

    expect(result.providerMessageId).toBe('console-1');
    expect(provider.outbox).toHaveLength(1);
    expect(provider.lastMessage?.body).toBe(message.body);
    expect(provider.lastMessage?.sentAt).toBeInstanceOf(Date);
  });

  it('never writes the body or the code to the log', async () => {
    // The whole point of this provider is that a log collector cannot read an
    // OTP out of it. This test asserts the log line, not the intent.
    const provider = new ConsoleSmsProvider();
    const logSpy = vi.spyOn(provider['logger'], 'log');
    const warnSpy = vi.spyOn(provider['logger'], 'warn');
    const errorSpy = vi.spyOn(provider['logger'], 'error');

    await provider.send(message);

    const lines = [...logSpy.mock.calls, ...warnSpy.mock.calls, ...errorSpy.mock.calls]
      .flat()
      .map((arg) => String(arg))
      .join('\n');

    expect(lines).toContain('123456'.length ? 'purpose=login' : '');
    expect(lines).not.toContain('123456');
    expect(lines).not.toContain('Do not share');
    // The masked number is allowed; the full one is not.
    expect(lines).not.toContain('+9779812345678');
    expect(lines).toContain('+977******5678');
  });

  it('bounds the outbox so a long dev session cannot grow it without limit', async () => {
    const provider = new ConsoleSmsProvider();
    for (let i = 0; i < 120; i += 1) {
      await provider.send({ ...message, body: `message ${i}` });
    }
    expect(provider.outbox).toHaveLength(50);
    // The newest survive.
    expect(provider.lastMessage?.body).toBe('message 119');
    expect(provider.outbox[0]?.body).toBe('message 70');
  });

  it('returns a copy, so a caller cannot mutate the history', async () => {
    const provider = new ConsoleSmsProvider();
    await provider.send(message);

    const snapshot = provider.outbox as unknown as unknown[];
    snapshot.length = 0;
    expect(provider.outbox).toHaveLength(1);
  });

  it('increments the provider message id per send', async () => {
    const provider = new ConsoleSmsProvider();
    await provider.send(message);
    await provider.send(message);
    expect(provider.lastMessage?.providerMessageId).toBe('console-2');
  });

  it('clearOutbox empties it without resetting the id sequence', async () => {
    const provider = new ConsoleSmsProvider();
    await provider.send(message);
    provider.clearOutbox();
    expect(provider.outbox).toHaveLength(0);
    const result = await provider.send(message);
    // Monotonic so two messages in one test never share an id.
    expect(result.providerMessageId).toBe('console-2');
  });
});
