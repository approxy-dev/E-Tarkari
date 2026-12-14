import { describe, expect, it } from 'vitest';
import { MAX_ISSUE_DESCRIPTION_LENGTH } from '../../modules/support/support.rules.js';
import { ReportOrderIssueBodySchema, SupportInfoSchema } from './support.schema.js';

describe('support schemas (T7.09)', () => {
  it('accepts every category with a description, trimming it', () => {
    for (const category of [
      'missing_items',
      'quality',
      'late_delivery',
      'rider_behaviour',
      'payment',
      'other',
    ]) {
      const parsed = ReportOrderIssueBodySchema.parse({
        category,
        description: '  something happened  ',
      });
      expect(parsed).toEqual({ category, description: 'something happened' });
    }
  });

  it('refuses an unknown category, an empty/overlong description, extra keys', () => {
    expect(
      ReportOrderIssueBodySchema.safeParse({ category: 'refund', description: 'x' }).success,
    ).toBe(false);
    expect(
      ReportOrderIssueBodySchema.safeParse({ category: 'other', description: '   ' }).success,
    ).toBe(false);
    expect(
      ReportOrderIssueBodySchema.safeParse({
        category: 'other',
        description: 'x'.repeat(MAX_ISSUE_DESCRIPTION_LENGTH + 1),
      }).success,
    ).toBe(false);
    expect(
      ReportOrderIssueBodySchema.safeParse({
        category: 'other',
        description: 'x'.repeat(MAX_ISSUE_DESCRIPTION_LENGTH),
      }).success,
    ).toBe(true);
    expect(
      ReportOrderIssueBodySchema.safeParse({
        category: 'other',
        description: 'x',
        phone: '+9779812345678',
      }).success,
    ).toBe(false);
  });

  it('support info is the phone and nothing else', () => {
    expect(SupportInfoSchema.parse({ supportPhone: '' })).toEqual({ supportPhone: '' });
    // A response schema: unknown keys strip rather than refuse
    // (the e2e pins the exact wire shape); no email/hours field
    // exists to publish.
    expect(SupportInfoSchema.parse({ supportPhone: '+9779812345678', email: 'a@b.c' })).toEqual({
      supportPhone: '+9779812345678',
    });
  });
});
