import { describe, expect, it } from 'vitest';
import { smsHealthKey, smsHealthKeys, sumSmsHealth } from './sms-health.js';

describe('sms health counters', () => {
  it('buckets attempts/failures into 5-minute keys', () => {
    const at = 1_700_000_123_456;
    expect(smsHealthKey('attempts', at)).toBe(smsHealthKey('attempts', at + 60_000));
    expect(smsHealthKey('failures', at)).not.toBe(smsHealthKey('attempts', at));
  });

  it('reads twelve buckets ending at the current one', () => {
    const now = 1_700_000_123_456;
    const keys = smsHealthKeys('failures', now);
    expect(keys).toHaveLength(12);
    expect(keys[11]).toBe(smsHealthKey('failures', now));
    expect(new Set(keys).size).toBe(12);
  });

  it('sums mget values, treating null/garbage as zero', () => {
    expect(sumSmsHealth(['3', null, '2', 'junk', '-1'])).toBe(5);
    expect(sumSmsHealth([])).toBe(0);
  });
});
