import { dictionaries } from '@etarkari/shared/i18n';
import { describe, expect, it } from 'vitest';
import {
  CITY_PRESETS,
  buildCreateStoreBody,
  buildReplaceHoursBody,
  buildUpdateStoreBody,
  buildZoneBody,
  canCreateStore,
  canEditConfig,
  canEditProfile,
  canToggleOpen,
  defaultHoursWeek,
  emptyStoreDraft,
  hoursWeekFrom,
  isAcceptableStoreImage,
  isPinInsideNepal,
  isValidSlug,
  normalizeMoneyInput,
  parseCoordinate,
  parseZonePoints,
  planTierSync,
  slugPreview,
  storeDraftFrom,
  storeOpenState,
  uploadPutTarget,
  validateHoursWeek,
  validateStoreDraft,
  validateTierDrafts,
  validateZoneDraft,
  zonePointsText,
  zonePolygonFromPoints,
  type Store,
  type StoreDraft,
} from './store';

function validDraft(patch: Partial<StoreDraft> = {}): StoreDraft {
  return {
    ...emptyStoreDraft(),
    nameEn: 'Fresh Tarkari Pasal',
    nameNe: 'ताजा तरकारी पसल',
    phone: '9812345678',
    addressText: 'Baneshwor, Kathmandu',
    ...patch,
  };
}

const baseStore = {
  id: 'store-1',
  slug: 'fresh-tarkari-pasal',
  status: 'pending',
  isOpen: false,
  approvedAt: null,
  commissionRate: '10.00',
  nameEn: 'Fresh Tarkari Pasal',
  nameNe: 'ताजा तरकारी पसल',
  descriptionEn: null,
  descriptionNe: null,
  phone: '+9779812345678',
  email: null,
  addressText: 'Baneshwor, Kathmandu',
  addressTextNe: null,
  district: null,
  municipality: null,
  wardNo: null,
  latitude: 27.7172,
  longitude: 85.324,
  logoFileKey: null,
  bannerFileKey: null,
  registrationNumber: null,
  minOrderAmount: '0.00',
  freeDeliveryAbove: null,
  maxDeliveryDistanceM: 5000,
  avgPrepMinutes: 20,
} as unknown as Store;

describe('permissions mirror the API', () => {
  it('only owners create; profile owner-only; config owner/manager; toggle any staff', () => {
    expect(canCreateStore('store_owner')).toBe(true);
    expect(canCreateStore('store_staff')).toBe(false);
    expect(canCreateStore('admin')).toBe(false);
    expect(canEditProfile('owner')).toBe(true);
    expect(canEditProfile('manager')).toBe(false);
    expect(canEditProfile('staff')).toBe(false);
    expect(canEditConfig('owner')).toBe(true);
    expect(canEditConfig('manager')).toBe(true);
    expect(canEditConfig('staff')).toBe(false);
    expect(canToggleOpen('staff')).toBe(true);
    expect(canToggleOpen(null)).toBe(false);
  });
});

describe('slug preview mirrors API derivation', () => {
  it('folds, hyphenates, falls back and suffixes reserved words', () => {
    expect(slugPreview('Fresh Tarkari Pasal!')).toBe('fresh-tarkari-pasal');
    expect(slugPreview('Café Greens')).toBe('cafe-greens');
    expect(slugPreview('ताजा तरकारी')).toBe('store');
    expect(slugPreview('ab')).toBe('store');
    expect(slugPreview('Mine')).toBe('mine-store');
    expect(slugPreview('a'.repeat(100))).toHaveLength(80);
  });

  it('explicit slug validity', () => {
    expect(isValidSlug('fresh-tarkari-2')).toBe(true);
    expect(isValidSlug('Fresh')).toBe(false);
    expect(isValidSlug('-fresh')).toBe(false);
    expect(isValidSlug('fresh--tarkari')).toBe(false);
    expect(isValidSlug('ab')).toBe(false);
    expect(isValidSlug('settings')).toBe(false);
  });
});

describe('money stays a decimal string', () => {
  it('normalises without floats and refuses rounding cases', () => {
    expect(normalizeMoneyInput('500')).toBe('500.00');
    expect(normalizeMoneyInput('500.5')).toBe('500.50');
    expect(normalizeMoneyInput('०५००.५०')).toBe('500.50');
    expect(normalizeMoneyInput('0')).toBe('0.00');
    expect(normalizeMoneyInput('500.555')).toBeNull();
    expect(normalizeMoneyInput('-5')).toBeNull();
    expect(normalizeMoneyInput('1,000')).toBeNull();
    expect(normalizeMoneyInput('')).toBeNull();
    expect(normalizeMoneyInput('12345678901')).toBeNull();
  });
});

describe('map pin', () => {
  it('presets are inside Nepal and coordinates parse', () => {
    for (const city of CITY_PRESETS) {
      expect(isPinInsideNepal(city.latitude, city.longitude)).toBe(true);
      expect(dictionaries.en.console.store.cities[city.id as 'kathmandu']).toBeTruthy();
      expect(dictionaries.ne.console.store.cities[city.id as 'kathmandu']).toBeTruthy();
    }
    expect(parseCoordinate('२७.७१७२')).toBe(27.7172);
    expect(parseCoordinate('27.7172x')).toBeNull();
    expect(isPinInsideNepal(28.6, 77.2)).toBe(false);
  });
});

describe('store draft validation + bodies', () => {
  it('a valid draft passes and builds a create body without slug/commission', () => {
    const draft = validDraft({ minOrderAmount: '300', freeDeliveryAbove: '1000.5' });
    expect(validateStoreDraft(draft)).toEqual({});
    const body = buildCreateStoreBody(draft);
    expect(body.slug).toBeUndefined();
    expect(body.phone).toBe('+9779812345678');
    expect(body.minOrderAmount).toBe('300.00');
    expect(body.freeDeliveryAbove).toBe('1000.50');
    expect(body).not.toHaveProperty('commissionRate');
    expect(body.email).toBeNull();
  });

  it('explicit slug is sent; cleared optionals are null on update', () => {
    const body = buildCreateStoreBody(validDraft({ slug: 'my-pasal' }));
    expect(body.slug).toBe('my-pasal');
    const update = buildUpdateStoreBody(validDraft({ slug: 'renamed-pasal' }), baseStore);
    expect(update.slug).toBe('renamed-pasal');
    expect(update.descriptionEn).toBeNull();
  });

  it('slug is omitted on update once approved or unchanged', () => {
    const approved = { ...baseStore, status: 'approved' } as Store;
    expect(buildUpdateStoreBody(validDraft({ slug: 'renamed' }), approved).slug).toBeUndefined();
    expect(
      buildUpdateStoreBody(validDraft({ slug: baseStore.slug }), baseStore).slug,
    ).toBeUndefined();
  });

  it('flags required bilingual names, bad phone/email/slug/pin/money/ranges', () => {
    const errors = validateStoreDraft(
      validDraft({
        nameNe: ' ',
        slug: 'Bad Slug',
        phone: '123',
        email: 'nope',
        latitude: '28.6',
        longitude: '77.2',
        minOrderAmount: '10.999',
        wardNo: '40',
        maxDeliveryDistanceM: '50',
        avgPrepMinutes: '0',
      }),
    );
    expect(errors.nameNe).toBe('required');
    expect(errors.slug).toBe('slugFormat');
    expect(errors.phone).toBe('phoneInvalid');
    expect(errors.email).toBe('emailInvalid');
    expect(errors.latitude).toBe('pinOutsideNepal');
    expect(errors.minOrderAmount).toBe('moneyInvalid');
    expect(errors.wardNo).toBe('wardRange');
    expect(errors.maxDeliveryDistanceM).toBe('distanceRange');
    expect(errors.avgPrepMinutes).toBe('prepRange');
  });

  it('draft round-trips from a store response', () => {
    const draft = storeDraftFrom(baseStore);
    expect(draft.slug).toBe(baseStore.slug);
    expect(draft.latitude).toBe('27.7172');
    expect(validateStoreDraft(draft)).toEqual({});
  });
});

describe('closed reason precedence', () => {
  const approved = {
    status: 'approved',
    isOpen: true,
    approvedAt: '2026-12-14T00:00:00Z',
  } as const;
  it('lifecycle beats switch beats hours', () => {
    expect(storeOpenState({ status: 'pending', isOpen: false, approvedAt: null }, null)).toBe(
      'pending',
    );
    expect(storeOpenState({ status: 'suspended', isOpen: false, approvedAt: 'x' }, null)).toBe(
      'suspended',
    );
    expect(storeOpenState({ status: 'closed', isOpen: false, approvedAt: null }, null)).toBe(
      'rejected',
    );
    expect(storeOpenState({ status: 'closed', isOpen: false, approvedAt: 'x' }, null)).toBe(
      'closedByAdmin',
    );
    expect(
      storeOpenState({ ...approved, isOpen: false }, { configured: true, openNow: false }),
    ).toBe('toggleOff');
    expect(storeOpenState(approved, { configured: true, openNow: false })).toBe('outsideHours');
    expect(storeOpenState(approved, { configured: false, openNow: true })).toBe('open');
    expect(storeOpenState(approved, null)).toBe('open');
  });
});

describe('hours editor logic', () => {
  it('default week is valid and replaces as seven sorted days', () => {
    const week = defaultHoursWeek();
    expect(validateHoursWeek(week)).toEqual({});
    const body = buildReplaceHoursBody(week);
    expect(body.days).toHaveLength(7);
    expect(body.days[0]).toEqual({
      dayOfWeek: 0,
      intervals: [{ openTime: '06:00', closeTime: '21:00' }],
    });
  });

  it('unconfigured hours start from the default week, configured round-trip', () => {
    const unconfigured = {
      storeId: 's',
      timezone: 'Asia/Kathmandu',
      configured: false,
      openNow: true,
      days: Array.from({ length: 7 }, (_, dayOfWeek) => ({ dayOfWeek, intervals: [] })),
    };
    expect(hoursWeekFrom(unconfigured).every((day) => !day.closed)).toBe(true);
    const configured = {
      ...unconfigured,
      configured: true,
      days: unconfigured.days.map((day) =>
        day.dayOfWeek === 6
          ? { dayOfWeek: 6, intervals: [] }
          : { ...day, intervals: [{ openTime: '07:00', closeTime: '20:00' }] },
      ),
    };
    const week = hoursWeekFrom(configured);
    expect(week[6]?.closed).toBe(true);
    expect(buildReplaceHoursBody(week).days[6]?.intervals).toEqual([]);
  });

  it('rejects midnight crossing, overlap, empty week and bad times', () => {
    const week = defaultHoursWeek();
    week[1] = {
      dayOfWeek: 1,
      closed: false,
      intervals: [{ openTime: '22:00', closeTime: '02:00' }],
    };
    expect(validateHoursWeek(week)[1]).toBe('hoursCloseNotAfterOpen');

    const overlap = defaultHoursWeek();
    overlap[2] = {
      dayOfWeek: 2,
      closed: false,
      intervals: [
        { openTime: '06:00', closeTime: '13:00' },
        { openTime: '12:00', closeTime: '21:00' },
      ],
    };
    expect(validateHoursWeek(overlap)[2]).toBe('hoursOverlap');

    const adjacent = defaultHoursWeek();
    adjacent[2] = {
      dayOfWeek: 2,
      closed: false,
      intervals: [
        { openTime: '06:00', closeTime: '13:00' },
        { openTime: '13:00', closeTime: '21:00' },
      ],
    };
    expect(validateHoursWeek(adjacent)).toEqual({});

    const allClosed = defaultHoursWeek().map((day) => ({ ...day, closed: true }));
    expect(validateHoursWeek(allClosed).week).toBe('hoursWeekEmpty');

    const badTime = defaultHoursWeek();
    badTime[0] = {
      dayOfWeek: 0,
      closed: false,
      intervals: [{ openTime: '24:00', closeTime: '23:00' }],
    };
    expect(validateHoursWeek(badTime)[0]).toBe('hoursTimeFormat');
  });
});

describe('delivery tiers', () => {
  it('validates distance, fee and duplicate thresholds', () => {
    expect(
      validateTierDrafts([
        { id: null, upToDistanceM: '2000', fee: '50' },
        { id: null, upToDistanceM: '2000', fee: '60' },
        { id: null, upToDistanceM: '50', fee: 'x' },
      ]),
    ).toEqual({ 1: 'tierDuplicateDistance', 2: 'tierDistanceRange' });
  });

  it('sync plan creates, updates, deletes and leaves untouched rows alone', () => {
    const existing = [
      { id: 'a', storeId: 's', upToDistanceM: 2000, fee: '50.00' },
      { id: 'b', storeId: 's', upToDistanceM: 5000, fee: '100.00' },
      { id: 'c', storeId: 's', upToDistanceM: 8000, fee: '150.00' },
    ];
    const plan = planTierSync(existing, [
      { id: 'a', upToDistanceM: '2000', fee: '50' },
      { id: 'b', upToDistanceM: '5000', fee: '120' },
      { id: null, upToDistanceM: '10000', fee: '200' },
    ]);
    expect(plan.updates).toEqual([{ id: 'b', upToDistanceM: 5000, fee: '120.00' }]);
    expect(plan.creates).toEqual([{ upToDistanceM: 10000, fee: '200.00' }]);
    expect(plan.deletes).toEqual(['c']);
  });
});

describe('delivery zones (coordinate list polygon)', () => {
  const triangle = '27.70, 85.30\n27.72, 85.30\n27.71, 85.33';

  it('parses, closes the GeoJSON ring as [lng, lat], and round-trips', () => {
    const parsed = parseZonePoints(triangle);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const polygon = zonePolygonFromPoints(parsed.points);
    expect(polygon.coordinates[0]).toEqual([
      [85.3, 27.7],
      [85.3, 27.72],
      [85.33, 27.71],
      [85.3, 27.7],
    ]);
    const zone = {
      id: 'z',
      storeId: 's',
      name: 'Core',
      fee: '40.00',
      minOrderAmount: '0.00',
      isActive: true,
      area: polygon,
      createdAt: '',
      updatedAt: '',
    };
    expect(parseZonePoints(zonePointsText(zone)).ok).toBe(true);
    // A fully-closed ring typed by hand is tolerated.
    expect(parseZonePoints(`${triangle}\n27.70, 85.30`).ok).toBe(true);
  });

  it('rejects bad lines, too few points, outside Nepal and self-intersection', () => {
    expect(parseZonePoints('27.70\n27.72, 85.30\n27.71, 85.33')).toMatchObject({
      ok: false,
      error: 'zoneLineInvalid',
      line: 1,
    });
    expect(parseZonePoints('27.70, 85.30\n27.72, 85.30')).toMatchObject({
      ok: false,
      error: 'zoneTooFewPoints',
    });
    expect(parseZonePoints('28.60, 77.20\n27.72, 85.30\n27.71, 85.33')).toMatchObject({
      ok: false,
      error: 'zoneOutsideNepal',
    });
    // Bow-tie.
    expect(parseZonePoints('27.70, 85.30\n27.72, 85.33\n27.72, 85.30\n27.70, 85.33')).toMatchObject(
      { ok: false, error: 'zoneSelfIntersecting' },
    );
  });

  it('zone draft validation + body', () => {
    const draft = {
      name: 'Core',
      fee: '40',
      minOrderAmount: '',
      isActive: true,
      pointsText: triangle,
    };
    expect(validateZoneDraft(draft)).toEqual({});
    const body = buildZoneBody(draft);
    expect(body.fee).toBe('40.00');
    expect(body.minOrderAmount).toBe('0.00');
    // Holes from an existing zone survive an exterior-ring edit.
    const hole: Array<[number, number]> = [
      [85.31, 27.7],
      [85.32, 27.7],
      [85.315, 27.71],
      [85.31, 27.7],
    ];
    expect(buildZoneBody({ ...draft, holes: [hole] }).area.coordinates).toHaveLength(2);
    expect(buildZoneBody({ ...draft, holes: [hole] }).area.coordinates[1]).toEqual(hole);
    expect(validateZoneDraft({ ...draft, name: ' ', fee: 'x' })).toEqual({
      name: 'required',
      fee: 'moneyInvalid',
    });
  });
});

describe('uploads', () => {
  it('image type/size gate and PUT target session rules', () => {
    expect(isAcceptableStoreImage({ type: 'image/png', size: 1024 })).toBe(true);
    expect(isAcceptableStoreImage({ type: 'image/gif', size: 1024 })).toBe(false);
    expect(isAcceptableStoreImage({ type: 'image/png', size: 6 * 1024 * 1024 })).toBe(false);
    expect(
      uploadPutTarget({ uploadUrl: '/api/v1/me/uploads/x/content' }, 'http://localhost:4000'),
    ).toEqual({
      url: 'http://localhost:4000/api/v1/me/uploads/x/content',
      withSession: true,
    });
    expect(
      uploadPutTarget({ uploadUrl: 'https://bucket.example.com/k?sig=1' }, 'http://localhost:4000')
        .withSession,
    ).toBe(false);
    // Same-origin mode (empty base): relative grant stays relative and
    // session-carrying via the Next.js proxy; presigned stays bare.
    expect(uploadPutTarget({ uploadUrl: '/api/v1/me/uploads/x/content' }, '')).toEqual({
      url: '/api/v1/me/uploads/x/content',
      withSession: true,
    });
    expect(
      uploadPutTarget({ uploadUrl: 'https://bucket.example.com/k?sig=1' }, '').withSession,
    ).toBe(false);
  });
});

describe('store i18n coverage', () => {
  it('every validation suffix and status state has en + ne copy', () => {
    const suffixes = [
      'required',
      'tooLong',
      'slugFormat',
      'phoneInvalid',
      'emailInvalid',
      'wardRange',
      'coordinateInvalid',
      'pinOutsideNepal',
      'moneyInvalid',
      'distanceRange',
      'prepRange',
      'hoursDayEmpty',
      'hoursTooManyIntervals',
      'hoursTimeFormat',
      'hoursCloseNotAfterOpen',
      'hoursOverlap',
      'hoursWeekEmpty',
      'tierDistanceRange',
      'tierDuplicateDistance',
      'zoneLineInvalid',
      'zoneTooFewPoints',
      'zoneOutsideNepal',
      'zoneSelfIntersecting',
    ] as const;
    for (const suffix of suffixes) {
      expect(dictionaries.en.console.store.validation[suffix]).toBeTruthy();
      expect(dictionaries.ne.console.store.validation[suffix]).toBeTruthy();
    }
    for (const state of [
      'pending',
      'rejected',
      'suspended',
      'closedByAdmin',
      'toggleOff',
      'outsideHours',
      'open',
    ] as const) {
      expect(dictionaries.en.console.store.status[`${state}Title`]).toBeTruthy();
      expect(dictionaries.ne.console.store.status[`${state}Help`]).toBeTruthy();
    }
  });
});
