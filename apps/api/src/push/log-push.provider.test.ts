import { describe, expect, it } from 'vitest';
import { LogPushProvider } from './log-push.provider.js';

/**
 * The log provider (T7.07) accepts every push, never reports a
 * token dead (it has no provider to learn that from), and its
 * outbox — the test seam — carries no token.
 */
describe('LogPushProvider', () => {
  it('accepts, records without the token, and never prunes', async () => {
    const provider = new LogPushProvider();
    const result = await provider.send({
      token: 'secret-device-token',
      platform: 'ios',
      title: 'New delivery offer',
      body: 'A delivery 1.2 km away is waiting.',
      data: { assignmentId: '00000000-0000-4000-8000-000000000001' },
    });
    expect(result).toEqual({ status: 'sent', providerMessageId: 'log-1' });
    expect(provider.outbox).toHaveLength(1);
    expect(provider.outbox[0]?.platform).toBe('ios');
    expect(JSON.stringify(provider.outbox)).not.toContain('secret-device-token');
  });

  it('bounds the outbox and clears it', async () => {
    const provider = new LogPushProvider();
    for (let i = 0; i < 55; i += 1) {
      await provider.send({
        token: `token-${i}`,
        platform: 'android',
        title: 't',
        body: 'b',
        data: {},
      });
    }
    expect(provider.outbox).toHaveLength(50);
    expect(provider.outbox[0]?.providerMessageId).toBe('log-6');
    provider.clearOutbox();
    expect(provider.outbox).toHaveLength(0);
  });
});
