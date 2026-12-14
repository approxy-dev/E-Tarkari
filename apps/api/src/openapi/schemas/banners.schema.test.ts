import { describe, expect, it } from 'vitest';
import {
  BannerAdminListQuerySchema,
  CreateBannerBodySchema,
  UpdateBannerBodySchema,
} from './banners.schema.js';

/**
 * Banner body schemas (T7.03): the create-time pair/window
 * judgements and the PATCH half-pair deferral. The merged-row
 * judgements are the service's (proven in the e2e); what the
 * schema must refuse on its own is pinned here.
 */

const UPLOAD_ID = '123e4567-e89b-12d3-a456-426614174000';
const TARGET_ID = '123e4567-e89b-12d3-a456-426614174001';

function rulesOf(result: { success: boolean; error?: { issues: unknown[] } }): string[] {
  if (result.success) return [];
  return (result.error?.issues ?? []).map((issue) => {
    const params = (issue as { params?: { rule?: string } }).params;
    return params?.rule ?? 'unruled';
  });
}

const validCreate = {
  titleEn: 'Dashain sale',
  titleNe: 'दशैं बिक्री',
  imageUploadId: UPLOAD_ID,
};

describe('CreateBannerBodySchema', () => {
  it('accepts a minimal banner (link defaults to none)', () => {
    const parsed = CreateBannerBodySchema.parse(validCreate);
    expect(parsed.linkType).toBeUndefined();
    expect(parsed.titleNe).toBe('दशैं बिक्री');
  });

  it('requires both titles and the image upload', () => {
    expect(CreateBannerBodySchema.safeParse({ ...validCreate, titleNe: '' }).success).toBe(false);
    const { titleNe: _ne, ...noNe } = validCreate;
    expect(CreateBannerBodySchema.safeParse(noNe).success).toBe(false);
    const { imageUploadId: _img, ...noImage } = validCreate;
    expect(CreateBannerBodySchema.safeParse(noImage).success).toBe(false);
    expect(
      CreateBannerBodySchema.safeParse({ ...validCreate, imageUploadId: 'not-a-uuid' }).success,
    ).toBe(false);
  });

  it('judges the link pair together', () => {
    // A target beside the default `none` is refused, not dropped.
    expect(
      rulesOf(CreateBannerBodySchema.safeParse({ ...validCreate, linkTarget: TARGET_ID })),
    ).toContain('link_target_not_allowed');
    expect(
      rulesOf(CreateBannerBodySchema.safeParse({ ...validCreate, linkType: 'category' })),
    ).toContain('link_target_required');
    expect(
      CreateBannerBodySchema.safeParse({
        ...validCreate,
        linkType: 'category',
        linkTarget: TARGET_ID,
      }).success,
    ).toBe(true);
    expect(
      rulesOf(
        CreateBannerBodySchema.safeParse({
          ...validCreate,
          linkType: 'url',
          linkTarget: 'javascript:alert(1)',
        }),
      ),
    ).toContain('link_url_invalid');
    expect(
      CreateBannerBodySchema.safeParse({
        ...validCreate,
        linkType: 'url',
        linkTarget: 'https://example.com/sale',
      }).success,
    ).toBe(true);
  });

  it('judges a closed window, allows open bounds', () => {
    expect(
      rulesOf(
        CreateBannerBodySchema.safeParse({
          ...validCreate,
          startsAt: '2026-12-27T00:00:00.000Z',
          endsAt: '2026-12-20T00:00:00.000Z',
        }),
      ),
    ).toContain('banner_window_invalid');
    expect(
      CreateBannerBodySchema.safeParse({ ...validCreate, startsAt: '2026-12-20T00:00:00.000Z' })
        .success,
    ).toBe(true);
    expect(CreateBannerBodySchema.safeParse({ ...validCreate, endsAt: null }).success).toBe(true);
  });

  it('refuses unknown fields and out-of-bound sort orders', () => {
    expect(CreateBannerBodySchema.safeParse({ ...validCreate, placement: 'home' }).success).toBe(
      false,
    );
    expect(CreateBannerBodySchema.safeParse({ ...validCreate, sortOrder: 100_001 }).success).toBe(
      false,
    );
    expect(CreateBannerBodySchema.safeParse({ ...validCreate, sortOrder: -5 }).success).toBe(true);
  });
});

describe('UpdateBannerBodySchema', () => {
  it('requires at least one field', () => {
    expect(rulesOf(UpdateBannerBodySchema.safeParse({}))).toContain('required');
    expect(UpdateBannerBodySchema.safeParse({ sortOrder: 3 }).success).toBe(true);
  });

  it('judges a pair sent together, defers a half-pair to the merged row', () => {
    expect(
      rulesOf(UpdateBannerBodySchema.safeParse({ linkType: 'none', linkTarget: TARGET_ID })),
    ).toContain('link_target_not_allowed');
    // Half-pairs parse: the other half lives on the stored banner.
    expect(UpdateBannerBodySchema.safeParse({ linkType: 'url' }).success).toBe(true);
    expect(UpdateBannerBodySchema.safeParse({ linkTarget: null }).success).toBe(true);
    expect(UpdateBannerBodySchema.safeParse({ startsAt: null }).success).toBe(true);
  });
});

describe('BannerAdminListQuerySchema', () => {
  it('accepts the state/linkType filters and refuses others', () => {
    expect(BannerAdminListQuerySchema.parse({ state: 'expired' }).state).toBe('expired');
    expect(BannerAdminListQuerySchema.parse({ linkType: 'offer' }).linkType).toBe('offer');
    expect(BannerAdminListQuerySchema.safeParse({ state: 'paused' }).success).toBe(false);
    expect(BannerAdminListQuerySchema.safeParse({ isActive: 'true' }).success).toBe(false);
  });
});
