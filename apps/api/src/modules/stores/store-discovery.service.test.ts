import { describe, expect, it, vi } from 'vitest';
import { decodeCursor } from '../../common/pagination/pagination.js';
import type { StoragePort } from '../../storage/storage.port.js';
import type {
  DiscoveryDetailRow,
  DiscoveryGeoRow,
  DiscoveryListRow,
  StoreDiscoveryRepository,
} from './store-discovery.repository.js';
import { StoreDiscoveryService } from './store-discovery.service.js';

/**
 * Discovery mapping against a fake repository (T4.01): quote fields
 * present with a point and null without, zone-vs-tier fee source,
 * the minimum-order rule, cursor minting from the last returned
 * row, and the slug 404s. SQL behaviour is the e2e suite's job.
 */

const STORE_ID = '44444444-4444-4444-8444-444444444444';
const OTHER_ID = '55555555-5555-4555-8555-555555555555';

function listRow(overrides: Partial<DiscoveryListRow> = {}): DiscoveryListRow {
  return {
    id: STORE_ID,
    slug: 'fresh-pasal',
    name_en: 'Fresh Pasal',
    name_ne: 'ताजा पसल',
    logo_url: null,
    banner_url: 'store_banner/cover.png',
    rating_avg: '4.50',
    rating_count: 12,
    is_open: true,
    open_now: true,
    min_order_amount: '200.00',
    free_delivery_above: '1000.00',
    address_text: 'Main Road',
    district: 'Kathmandu',
    municipality: 'Kathmandu',
    ward_no: 1,
    ...overrides,
  };
}

function geoRow(overrides: Partial<DiscoveryGeoRow> = {}): DiscoveryGeoRow {
  return {
    ...listRow(),
    priced: true,
    distance_m: 1000,
    fee: '30.00',
    quote_min_order: '200.00',
    reason: null,
    zone_covers: false,
    bucket: 0,
    ...overrides,
  };
}

function detailRow(overrides: Partial<DiscoveryDetailRow> = {}): DiscoveryDetailRow {
  return {
    id: STORE_ID,
    slug: 'fresh-pasal',
    name_en: 'Fresh Pasal',
    name_ne: 'ताजा पसल',
    description_en: null,
    description_ne: null,
    logo_url: 'store_logo/abc.png',
    banner_url: null,
    phone: '+9779812345678',
    email: null,
    address_text: 'Main Road',
    address_text_ne: null,
    district: 'Kathmandu',
    municipality: 'Kathmandu',
    ward_no: 1,
    latitude: 28.687,
    longitude: 80.589,
    rating_avg: '4.50',
    rating_count: 12,
    is_open: true,
    open_now: false,
    timezone: 'Asia/Kathmandu',
    avg_prep_minutes: 20,
    min_order_amount: '200.00',
    free_delivery_above: null,
    max_delivery_distance_m: 5000,
    hours: [{ dayOfWeek: 1, openTime: '07:00', closeTime: '21:00' }],
    tiers: [{ upToDistanceM: 2000, fee: '30.00' }],
    zones: [],
    ...overrides,
  };
}

const storage = {
  publicUrl: (key: string) => `https://cdn.example/${key}`,
} as unknown as StoragePort;

function makeService(repo: Partial<StoreDiscoveryRepository>): StoreDiscoveryService {
  return new StoreDiscoveryService(repo as StoreDiscoveryRepository, storage);
}

describe('StoreDiscoveryService.list with a point', () => {
  it('maps the quote verdict, tier fee source and quote minimum', async () => {
    const listNear = vi.fn(async () => [geoRow()]);
    const service = makeService({ listNear });
    const page = await service.list({ latitude: 28.696, longitude: 80.589 });
    expect(listNear).toHaveBeenCalledWith(
      expect.objectContaining({ latitude: 28.696, longitude: 80.589, fetchLimit: 21 }),
    );
    expect(page.nextCursor).toBeNull();
    expect(page.items[0]).toMatchObject({
      slug: 'fresh-pasal',
      // Cover band is the banner, never the logo (Phase G visual QA).
      bannerUrl: 'https://cdn.example/store_banner/cover.png',
      logoUrl: null,
      distanceM: 1000,
      serviceable: true,
      reason: null,
      fee: '30.00',
      feeSource: 'tier',
      minOrderAmount: '200.00',
      openNow: true,
    });
    // Commercial terms never reach the card.
    expect(page.items[0]).not.toHaveProperty('commissionRate');
    expect(page.items[0]).not.toHaveProperty('ownerId');
  });

  it('a covering zone is the fee source and may raise the minimum', async () => {
    const service = makeService({
      listNear: vi.fn(async () => [
        geoRow({ zone_covers: true, fee: '50.00', quote_min_order: '500.00' }),
      ]),
    });
    const page = await service.list({ latitude: 28.696, longitude: 80.589 });
    expect(page.items[0]).toMatchObject({
      fee: '50.00',
      feeSource: 'zone',
      minOrderAmount: '500.00',
    });
  });

  it('unpriced rows keep the store base minimum and no fee source', async () => {
    const service = makeService({
      listNear: vi.fn(async () => [
        geoRow({
          priced: false,
          fee: null,
          quote_min_order: null,
          reason: 'out_of_range',
          bucket: 2,
          distance_m: 7000,
        }),
      ]),
    });
    const page = await service.list({ latitude: 28.75, longitude: 80.589 });
    expect(page.items[0]).toMatchObject({
      serviceable: false,
      reason: 'out_of_range',
      fee: null,
      feeSource: null,
      minOrderAmount: '200.00',
    });
  });

  it('mints the cursor from the last returned row, not the extra row', async () => {
    const rows = [
      geoRow({ bucket: 0, distance_m: 500 }),
      geoRow({ id: OTHER_ID, bucket: 1, distance_m: 900, open_now: false }),
    ];
    const service = makeService({ listNear: vi.fn(async () => rows) });
    const page = await service.list({ latitude: 28.696, longitude: 80.589, limit: 1 });
    expect(page.items).toHaveLength(1);
    expect(
      decodeCursor(page.nextCursor as string, { b: 'number', d: 'number', id: 'string' }),
    ).toEqual({
      b: 0,
      d: 500,
      id: STORE_ID,
    });
  });
});

describe('StoreDiscoveryService.list without a point', () => {
  it('quote fields are null (not evaluated), base minimum shown', async () => {
    const listByRating = vi.fn(async () => [listRow()]);
    const service = makeService({ listByRating });
    const page = await service.list({});
    expect(page.items[0]).toMatchObject({
      distanceM: null,
      serviceable: null,
      reason: null,
      fee: null,
      feeSource: null,
      minOrderAmount: '200.00',
      ratingAvg: '4.50',
    });
  });

  it('a geo cursor replayed point-less is a validation error', async () => {
    const service = makeService({ listByRating: vi.fn(async () => []) });
    const { encodeCursor } = await import('../../common/pagination/pagination.js');
    await expect(
      service.list({ cursor: encodeCursor({ b: 0, d: 10, id: STORE_ID }) }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

describe('StoreDiscoveryService.getBySlug', () => {
  it('renders the profile with a seven-day hours grid', async () => {
    const service = makeService({ findBySlug: vi.fn(async () => detailRow()) });
    const detail = await service.getBySlug('fresh-pasal');
    expect(detail.logoUrl).toBe('https://cdn.example/store_logo/abc.png');
    expect(detail.hours.configured).toBe(true);
    expect(detail.hours.days).toHaveLength(7);
    expect(detail.hours.days[1]?.intervals).toEqual([{ openTime: '07:00', closeTime: '21:00' }]);
    expect(detail.hours.days[0]?.intervals).toEqual([]);
    expect(detail).not.toHaveProperty('commissionRate');
    expect(detail).not.toHaveProperty('ownerId');
  });

  it('unconfigured hours read configured=false with an empty grid', async () => {
    const service = makeService({ findBySlug: vi.fn(async () => detailRow({ hours: [] })) });
    const detail = await service.getBySlug('fresh-pasal');
    expect(detail.hours.configured).toBe(false);
    expect(detail.hours.days.every((day) => day.intervals.length === 0)).toBe(true);
  });

  it('missing and unslug-shaped segments are the same 404', async () => {
    const findBySlug = vi.fn(async () => null);
    const service = makeService({ findBySlug });
    await expect(service.getBySlug('no-such-store')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.getBySlug('Not A Slug!')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    // The malformed segment never reaches the database.
    expect(findBySlug).toHaveBeenCalledTimes(1);
  });
});

describe('StoreDiscoveryService.getById (T8.04 banner resolution)', () => {
  it('renders the same profile addressed by id', async () => {
    const findById = vi.fn(async () => detailRow());
    const service = makeService({ findById });
    const detail = await service.getById(STORE_ID);
    expect(detail.id).toBe(STORE_ID);
    expect(detail).not.toHaveProperty('commissionRate');
    expect(findById).toHaveBeenCalledWith(STORE_ID);
  });

  it('missing and non-UUID ids are the same 404, malformed never queried', async () => {
    const findById = vi.fn(async () => null);
    const service = makeService({ findById });
    await expect(service.getById(STORE_ID)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(service.getById('fresh-pasal')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(findById).toHaveBeenCalledTimes(1);
  });
});
