import { dictionaries } from '@etarkari/shared/i18n';
import { describe, expect, it } from 'vitest';
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  BANNER_LINK_TYPES,
  BANNER_STATES,
  EMPTY_AUDIT_FILTERS,
  SETTING_DEFINITIONS,
  SETTING_GROUPS,
  auditDataLines,
  bannerDraftFrom,
  buildAuditQuery,
  buildCategoryTree,
  buildCreateBannerBody,
  buildCreateCategoryBody,
  buildSettingsPatch,
  buildUpdateBannerBody,
  buildUpdateCategoryBody,
  canParentCategory,
  categoryDepth,
  categoryDraftFrom,
  categoryParentOptions,
  categorySubtreeHeight,
  categorySubtreeIds,
  defaultReportRange,
  emptyBannerDraft,
  emptyCategoryDraft,
  flattenCategoryTree,
  formatSettingValue,
  isHttpsBannerUrl,
  isSecretAuditKey,
  missingSettingKeys,
  overviewReportCsv,
  parseSettingDraft,
  paymentsReportCsv,
  reportCsvFilename,
  reportPresetRange,
  ridersReportCsv,
  settingDefinition,
  settingDraftFrom,
  settingValuesEqual,
  unknownSettingKeys,
  validateAuditFilters,
  validateBannerDraft,
  validateCategoryDraft,
  validateReportRange,
  type Banner,
  type Category,
  type OverviewReport,
  type PaymentsReport,
  type PlatformSetting,
  type RidersReport,
} from './platform';

const ROOT = '11111111-1111-4111-8111-111111111111';
const CHILD = '22222222-2222-4222-8222-222222222222';
const GRANDCHILD = '33333333-3333-4333-8333-333333333333';
const OTHER_ROOT = '44444444-4444-4444-8444-444444444444';

function category(partial: Partial<Category> & { id: string }): Category {
  return {
    parentId: null,
    nameEn: 'Vegetables',
    nameNe: 'तरकारी',
    slug: 'vegetables',
    sortOrder: 0,
    isActive: true,
    imageFileKey: null,
    imageUrl: null,
    defaultImage: null,
    ...partial,
  };
}

const TREE: Category[] = [
  category({ id: ROOT, nameEn: 'Vegetables', slug: 'vegetables', sortOrder: 0 }),
  category({ id: CHILD, parentId: ROOT, nameEn: 'Leafy', slug: 'leafy', sortOrder: 0 }),
  category({
    id: GRANDCHILD,
    parentId: CHILD,
    nameEn: 'Spinach',
    slug: 'spinach',
    sortOrder: 0,
  }),
  category({ id: OTHER_ROOT, nameEn: 'Fruits', slug: 'fruits', sortOrder: 1 }),
];

describe('category tree', () => {
  it('builds the tree with depths, keeping API sibling order', () => {
    const flat = flattenCategoryTree(buildCategoryTree(TREE));
    expect(flat.map((node) => [node.category.id, node.depth])).toEqual([
      [ROOT, 1],
      [CHILD, 2],
      [GRANDCHILD, 3],
      [OTHER_ROOT, 1],
    ]);
  });

  it('surfaces an orphan as a root instead of dropping it', () => {
    const orphan = category({ id: CHILD, parentId: ROOT });
    const flat = flattenCategoryTree(buildCategoryTree([orphan]));
    expect(flat).toHaveLength(1);
    expect(flat[0]?.depth).toBe(1);
  });

  it('computes subtree ids, height and depth', () => {
    expect([...categorySubtreeIds(TREE, ROOT)].sort()).toEqual([ROOT, CHILD, GRANDCHILD].sort());
    expect(categorySubtreeHeight(TREE, ROOT)).toBe(3);
    expect(categorySubtreeHeight(TREE, GRANDCHILD)).toBe(1);
    expect(categoryDepth(TREE, GRANDCHILD)).toBe(3);
    expect(categoryDepth(TREE, 'missing')).toBeNull();
  });

  it('refuses cycle and depth-breaking parents, mirroring the API', () => {
    // Self and descendant parents are cycles.
    expect(canParentCategory(TREE, ROOT, ROOT)).toBe(false);
    expect(canParentCategory(TREE, ROOT, GRANDCHILD)).toBe(false);
    expect(canParentCategory(TREE, CHILD, GRANDCHILD)).toBe(false);
    // Moving the root (height 3) under another root exceeds 3 levels.
    expect(canParentCategory(TREE, ROOT, OTHER_ROOT)).toBe(false);
    // Moving the child (height 2) under another root fits exactly.
    expect(canParentCategory(TREE, CHILD, OTHER_ROOT)).toBe(true);
    // A new category under a grandchild would be level 4.
    expect(canParentCategory(TREE, null, GRANDCHILD)).toBe(false);
    expect(canParentCategory(TREE, null, CHILD)).toBe(true);
    expect(canParentCategory(TREE, ROOT, null)).toBe(true);
    expect(canParentCategory(TREE, null, 'missing')).toBe(false);
  });

  it('offers only safe parents in the picker', () => {
    const options = categoryParentOptions(TREE, CHILD).map((node) => node.category.id);
    expect(options).toEqual([ROOT, OTHER_ROOT]);
  });
});

describe('category drafts', () => {
  it('validates names, slug, sort and parent', () => {
    const draft = { ...emptyCategoryDraft(), nameEn: 'Herbs' };
    expect(validateCategoryDraft(draft, TREE, null)).toEqual({ nameNe: 'nameRequired' });
    expect(
      validateCategoryDraft({ ...draft, nameNe: 'जडिबुटी', slug: 'Bad Slug!' }, TREE, null).slug,
    ).toBe('slugInvalid');
    expect(
      validateCategoryDraft({ ...draft, nameNe: 'जडिबुटी', sortOrder: '१००००१' }, TREE, null)
        .sortOrder,
    ).toBe('sortInvalid');
    expect(
      validateCategoryDraft({ ...draft, nameNe: 'जडिबुटी', parentId: GRANDCHILD }, TREE, null)
        .parentId,
    ).toBe('parentInvalid');
    expect(
      validateCategoryDraft(
        { ...draft, nameNe: 'जडिबुटी', slug: 'herbs', sortOrder: '५' },
        TREE,
        null,
      ),
    ).toEqual({});
  });

  it('builds create bodies, omitting derived slug and appended sort', () => {
    const body = buildCreateCategoryBody({
      ...emptyCategoryDraft(ROOT),
      nameEn: ' Herbs ',
      nameNe: 'जडिबुटी',
    });
    expect(body).toEqual({
      nameEn: 'Herbs',
      nameNe: 'जडिबुटी',
      parentId: ROOT,
      isActive: true,
      imageFileKey: null,
      defaultImage: null,
    });
    const explicit = buildCreateCategoryBody({
      ...emptyCategoryDraft(),
      nameEn: 'Herbs',
      nameNe: 'जडिबुटी',
      slug: 'herbs',
      sortOrder: '३',
      imageFileKey: 'category_image/x.png',
    });
    expect(explicit.slug).toBe('herbs');
    expect(explicit.sortOrder).toBe(3);
    expect(explicit.imageFileKey).toBe('category_image/x.png');
  });

  it('builds update bodies with only changed fields', () => {
    const existing = TREE[1] as Category;
    expect(buildUpdateCategoryBody(categoryDraftFrom(existing), existing)).toEqual({});
    const moved = buildUpdateCategoryBody(
      { ...categoryDraftFrom(existing), parentId: null, isActive: false, imageFileKey: null },
      { ...existing, imageFileKey: 'category_image/old.png' },
    );
    expect(moved).toEqual({ parentId: null, isActive: false, imageFileKey: null });
  });
});

function banner(partial: Partial<Banner> = {}): Banner {
  return {
    id: '55555555-5555-4555-8555-555555555555',
    titleEn: 'Fresh today',
    titleNe: 'आज ताजा',
    imageFileKey: 'banner_image/x.png',
    imageUrl: 'https://example.test/x.png',
    linkType: 'none',
    linkTarget: null,
    sortOrder: 0,
    startsAt: null,
    endsAt: null,
    isActive: true,
    state: 'live',
    createdBy: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...partial,
  };
}

describe('banners', () => {
  it('judges https URLs like the API', () => {
    expect(isHttpsBannerUrl('https://example.com/x')).toBe(true);
    expect(isHttpsBannerUrl('http://example.com/x')).toBe(false);
    expect(isHttpsBannerUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpsBannerUrl('https://user:pass@example.com/')).toBe(false);
    expect(isHttpsBannerUrl('https://exa mple.com/')).toBe(false);
    expect(isHttpsBannerUrl('')).toBe(false);
  });

  it('validates titles, image, link pair, sort and window', () => {
    const draft = { ...emptyBannerDraft(), titleEn: 'Sale' };
    expect(validateBannerDraft(draft, 'create')).toEqual({
      titleNe: 'titleRequired',
      image: 'imageRequired',
    });
    const base = {
      ...draft,
      titleNe: 'बिक्री',
      imageUploadId: '66666666-6666-4666-8666-666666666666',
    };
    expect(validateBannerDraft(base, 'create')).toEqual({});
    expect(
      validateBannerDraft({ ...base, linkType: 'url', linkTarget: 'http://x.test' }, 'create')
        .linkTarget,
    ).toBe('linkUrlInvalid');
    expect(
      validateBannerDraft({ ...base, linkType: 'store', linkTarget: 'not-a-uuid' }, 'create')
        .linkTarget,
    ).toBe('linkTargetInvalid');
    expect(validateBannerDraft({ ...base, linkType: 'store', linkTarget: ROOT }, 'create')).toEqual(
      {},
    );
    expect(validateBannerDraft({ ...base, sortOrder: '-१००००१' }, 'create').sortOrder).toBe(
      'sortInvalid',
    );
    expect(
      validateBannerDraft(
        { ...base, startsAt: '2026-12-20T00:00', endsAt: '2026-12-20T00:00' },
        'create',
      ).endsAt,
    ).toBe('windowInvalid');
    expect(validateBannerDraft({ ...base, startsAt: '2026-02-31T00:00' }, 'create').startsAt).toBe(
      'windowInvalid',
    );
  });

  it('builds create bodies with the Kathmandu window as instants', () => {
    const body = buildCreateBannerBody({
      ...emptyBannerDraft(),
      titleEn: 'Sale',
      titleNe: 'बिक्री',
      imageUploadId: '66666666-6666-4666-8666-666666666666',
      startsAt: '2026-12-20T00:00',
      endsAt: '2026-12-27T00:00',
    });
    // Kathmandu midnight is 18:15 UTC the previous day.
    expect(body.startsAt).toBe('2026-12-19T18:15:00.000Z');
    expect(body.endsAt).toBe('2026-12-26T18:15:00.000Z');
    expect(body.linkType).toBe('none');
    expect(body.linkTarget).toBeNull();
  });

  it('sends the link pair together and only changed fields on update', () => {
    const existing = banner();
    expect(buildUpdateBannerBody(bannerDraftFrom(existing), existing)).toEqual({});
    const relinked = buildUpdateBannerBody(
      { ...bannerDraftFrom(existing), linkType: 'category', linkTarget: ROOT },
      existing,
    );
    expect(relinked).toEqual({ linkType: 'category', linkTarget: ROOT });
    const cleared = buildUpdateBannerBody(
      { ...bannerDraftFrom(banner({ startsAt: '2026-12-19T18:15:00.000Z' })), startsAt: '' },
      banner({ startsAt: '2026-12-19T18:15:00.000Z' }),
    );
    expect(cleared).toEqual({ startsAt: null });
  });
});

describe('platform settings registry', () => {
  it('mirrors the API allowlist keys in catalog order', () => {
    expect(SETTING_DEFINITIONS.map((definition) => definition.key)).toEqual([
      'cod_enabled',
      'maintenance_mode',
      'default_store_commission_pct',
      'default_rider_commission_pct',
      'weight_tolerance_pct',
      'order_accept_timeout_minutes',
      'dispatch_radius_m',
      'stale_ready_order_alert_minutes',
      'support_phone',
      'default_language',
      'min_app_version',
    ]);
    for (const definition of SETTING_DEFINITIONS) {
      expect(SETTING_GROUPS).toContain(definition.group);
    }
  });

  it('pins coverage against API response keys, unknown keys read-only', () => {
    const settings: PlatformSetting[] = SETTING_DEFINITIONS.map((definition) => ({
      key: definition.key,
      value: true,
      defaultValue: true,
      description: '',
      updatedAt: null,
      updatedBy: null,
    }));
    expect(unknownSettingKeys(settings)).toEqual([]);
    expect(missingSettingKeys(settings)).toEqual([]);
    const drifted = [
      ...settings.slice(1),
      { ...settings[0], key: 'future_key' } as PlatformSetting,
    ];
    expect(unknownSettingKeys(drifted)).toEqual(['future_key']);
    expect(missingSettingKeys(drifted)).toEqual(['cod_enabled']);
    expect(settingDefinition('future_key')).toBeNull();
  });

  it('parses drafts against the API bounds, refusing extra decimals', () => {
    const commission = settingDefinition('default_store_commission_pct');
    const tolerance = settingDefinition('weight_tolerance_pct');
    const timeout = settingDefinition('order_accept_timeout_minutes');
    const radius = settingDefinition('dispatch_radius_m');
    if (!commission || !tolerance || !timeout || !radius) throw new Error('registry');
    const draft = (text: string) => ({ bool: false, text, android: '', ios: '' });
    expect(parseSettingDraft(commission, draft('१२.५'))).toEqual({ ok: true, value: 12.5 });
    expect(parseSettingDraft(commission, draft('12.555')).ok).toBe(false);
    expect(parseSettingDraft(commission, draft('100.01')).ok).toBe(false);
    expect(parseSettingDraft(commission, draft('-1')).ok).toBe(false);
    // Weight tolerance: milli-percent precision, 0–50.
    expect(parseSettingDraft(tolerance, draft('5.125'))).toEqual({ ok: true, value: 5.125 });
    expect(parseSettingDraft(tolerance, draft('5.1255')).ok).toBe(false);
    expect(parseSettingDraft(tolerance, draft('50.001')).ok).toBe(false);
    expect(parseSettingDraft(timeout, draft('४'))).toEqual({
      ok: false,
      error: 'numberInvalid',
    });
    expect(parseSettingDraft(timeout, draft('1440'))).toEqual({ ok: true, value: 1440 });
    expect(parseSettingDraft(timeout, draft('30.5')).ok).toBe(false);
    expect(parseSettingDraft(radius, draft('99')).ok).toBe(false);
    expect(parseSettingDraft(radius, draft('50000'))).toEqual({ ok: true, value: 50000 });
  });

  it('parses phone, enum, version pair and boolean drafts', () => {
    const phone = settingDefinition('support_phone');
    const language = settingDefinition('default_language');
    const version = settingDefinition('min_app_version');
    const maintenance = settingDefinition('maintenance_mode');
    if (!phone || !language || !version || !maintenance) throw new Error('registry');
    const draft = (text: string) => ({ bool: false, text, android: '', ios: '' });
    expect(parseSettingDraft(phone, draft(''))).toEqual({ ok: true, value: '' });
    expect(parseSettingDraft(phone, draft('९८४१२३४५६७'))).toEqual({
      ok: true,
      value: '+9779841234567',
    });
    expect(parseSettingDraft(phone, draft('12345'))).toEqual({
      ok: false,
      error: 'phoneInvalid',
    });
    expect(parseSettingDraft(language, draft('ne'))).toEqual({ ok: true, value: 'ne' });
    expect(parseSettingDraft(language, draft('fr')).ok).toBe(false);
    expect(
      parseSettingDraft(version, { bool: false, text: '', android: '१.२.०', ios: '1.2.0' }),
    ).toEqual({ ok: true, value: { android: '1.2.0', ios: '1.2.0' } });
    expect(
      parseSettingDraft(version, { bool: false, text: '', android: '1.2', ios: '1.2.0' }).ok,
    ).toBe(false);
    expect(parseSettingDraft(maintenance, { bool: true, text: '', android: '', ios: '' })).toEqual({
      ok: true,
      value: true,
    });
  });

  it('round-trips drafts and compares values structurally', () => {
    expect(settingDraftFrom({ android: '1.0.0', ios: '2.0.0' })).toEqual({
      bool: false,
      text: '',
      android: '1.0.0',
      ios: '2.0.0',
    });
    expect(settingValuesEqual({ android: '1', ios: '2' }, { ios: '2', android: '1' })).toBe(true);
    expect(settingValuesEqual(10, 10)).toBe(true);
    expect(settingValuesEqual(true, false)).toBe(false);
    expect(buildSettingsPatch('maintenance_mode', true)).toEqual({ maintenance_mode: true });
    expect(formatSettingValue({ android: '1.0.0', ios: '1.0.0' })).toContain('1.0.0');
  });
});

describe('audit browser', () => {
  it('mirrors the closed filter vocabularies', () => {
    expect(AUDIT_ACTIONS).toContain('settings.update');
    expect(AUDIT_ACTIONS).toContain('platform_settings.update');
    expect(AUDIT_ENTITY_TYPES).toContain('settings');
    expect(AUDIT_ENTITY_TYPES).toContain('platform_settings');
    expect(new Set(AUDIT_ACTIONS).size).toBe(AUDIT_ACTIONS.length);
    expect(new Set(AUDIT_ENTITY_TYPES).size).toBe(AUDIT_ENTITY_TYPES.length);
  });

  it('validates filters like the API schema', () => {
    expect(validateAuditFilters(EMPTY_AUDIT_FILTERS)).toBeNull();
    expect(validateAuditFilters({ ...EMPTY_AUDIT_FILTERS, action: 'nope' })).toBe('actionUnknown');
    expect(validateAuditFilters({ ...EMPTY_AUDIT_FILTERS, entityType: 'nope' })).toBe(
      'entityTypeUnknown',
    );
    expect(validateAuditFilters({ ...EMPTY_AUDIT_FILTERS, entityId: 'x' })).toBe('entityIdInvalid');
    expect(validateAuditFilters({ ...EMPTY_AUDIT_FILTERS, actorId: ROOT })).toBeNull();
    expect(
      validateAuditFilters({ ...EMPTY_AUDIT_FILTERS, fromDay: '2026-12-10', toDay: '2026-12-01' }),
    ).toBe('rangeInverted');
    expect(validateAuditFilters({ ...EMPTY_AUDIT_FILTERS, fromDay: '2026-02-31' })).toBe(
      'dateInvalid',
    );
  });

  it('builds half-open Kathmandu-day queries', () => {
    const query = buildAuditQuery(
      {
        ...EMPTY_AUDIT_FILTERS,
        action: 'settings.update',
        fromDay: '2026-12-14',
        toDay: '2026-12-14',
      },
      'cursor-1',
      20,
    );
    expect(query).toEqual({
      limit: 20,
      action: 'settings.update',
      from: '2026-12-13T18:15:00.000Z',
      to: '2026-12-14T18:15:00.000Z',
      cursor: 'cursor-1',
    });
    expect(buildAuditQuery(EMPTY_AUDIT_FILTERS, null, 20)).toEqual({ limit: 20 });
  });

  it('withholds secret-shaped keys when rendering payloads', () => {
    expect(isSecretAuditKey('password_hash')).toBe(true);
    expect(isSecretAuditKey('refreshToken')).toBe(true);
    expect(isSecretAuditKey('phone')).toBe(true);
    expect(isSecretAuditKey('support_phone')).toBe(false);
    expect(isSecretAuditKey('license_expiry')).toBe(false);
    expect(isSecretAuditKey('maintenance_mode')).toBe(false);
    const lines = auditDataLines(
      {
        maintenance_mode: { old: false, new: true },
        support_phone: '+977******4567',
        nested: { api_key: 'should-not-render', note: 'ok' },
        list: [1, 2],
      },
      '[redacted]',
    );
    const rendered = lines.map((line) => `${line.key}=${line.value}`).join('\n');
    expect(rendered).toContain('maintenance_mode.new=true');
    expect(rendered).toContain('support_phone=+977******4567');
    expect(rendered).toContain('nested.api_key=[redacted]');
    expect(rendered).not.toContain('should-not-render');
    expect(auditDataLines(null, '[redacted]')).toEqual([]);
  });
});

describe('reports', () => {
  it('validates ranges like the API (366 Kathmandu days)', () => {
    expect(validateReportRange('2026-12-01', '2026-12-14')).toBeNull();
    expect(validateReportRange('2026-12-14', '2026-12-01')).toBe('rangeInverted');
    expect(validateReportRange('2025-01-01', '2026-12-31')).toBe('rangeTooLong');
    expect(validateReportRange('2026-02-31', '2026-12-01')).toBe('dateInvalid');
    // 2026-01-01..2027-01-01 inclusive is 366 days: allowed.
    expect(validateReportRange('2026-01-01', '2027-01-01')).toBeNull();
    expect(validateReportRange('2026-01-01', '2027-01-02')).toBe('rangeTooLong');
  });

  it('defaults and presets end today in Kathmandu', () => {
    const now = new Date('2026-12-14T12:00:00.000Z'); // 17:45 Kathmandu
    expect(defaultReportRange(now)).toEqual({ from: '2026-11-15', to: '2026-12-14' });
    expect(reportPresetRange('last7', now)).toEqual({ from: '2026-12-08', to: '2026-12-14' });
    expect(reportPresetRange('last90', now)).toEqual({ from: '2026-09-16', to: '2026-12-14' });
    // 19:00 UTC is already tomorrow in Kathmandu.
    expect(defaultReportRange(new Date('2026-12-14T19:00:00.000Z')).to).toBe('2026-12-15');
  });

  it('builds CSVs from fetched rows with server totals', () => {
    const overview: OverviewReport = {
      from: '2026-12-01',
      to: '2026-12-14',
      timezone: 'Asia/Kathmandu',
      ordersByStatus: [{ status: 'delivered', count: 3 }],
      totalOrders: 4,
      cancellationRatePct: '25.00',
      deliveredOrders: 3,
      gmv: '1500.00',
      averageOrderValue: '500.00',
      commissionEarned: '150.00',
      deliveryMargin: '-20.00',
      refundsProcessed: { count: 1, amount: '100.00' },
      newUsersByRole: [{ role: 'customer', count: 2 }],
      newUsersTotal: 2,
      newStores: 1,
      newRiders: 1,
    };
    const overviewCsv = overviewReportCsv(overview);
    expect(overviewCsv).toContain('totals,gmv,,1500.00');
    expect(overviewCsv).toContain('orders_by_status,delivered,3,');

    const riders: RidersReport = {
      from: '2026-12-01',
      to: '2026-12-14',
      timezone: 'Asia/Kathmandu',
      summary: {
        deliveries: 3,
        earnings: '240.00',
        activeRiders: 1,
        codOutstanding: '500.00',
        ridersWithCodOutstanding: 1,
      },
      riders: [{ riderId: ROOT, deliveries: 3, earnings: '240.00', codOutstanding: '500.00' }],
      ridersTotal: 1,
      truncated: false,
    };
    expect(ridersReportCsv(riders)).toContain(`${ROOT},3,240.00,500.00`);

    const payments: PaymentsReport = {
      from: '2026-12-01',
      to: '2026-12-14',
      timezone: 'Asia/Kathmandu',
      payments: [{ method: 'cod', purpose: 'order', status: 'paid', count: 3, amount: '1700.00' }],
      refunds: [{ status: 'processed', count: 1, amount: '100.00' }],
      walletMovements: [
        { reason: 'refund', count: 1, credits: '100.00', debits: '0.00', net: '100.00' },
      ],
      summary: {
        orderPaymentsCollected: '1700.00',
        walletTopupsCollected: '0.00',
        refundsProcessed: '100.00',
        netCollected: '1600.00',
        pendingRefundCount: 2,
        pendingRefundAmount: '300.00',
        walletBalanceTotal: '900.00',
        walletCount: 5,
      },
      reconciliation: {
        checkedAt: '2026-12-14T00:00:00.000Z',
        totalFindings: 0,
        orderPaymentStatusMismatches: { count: 0, truncated: false, items: [] },
        walletBalanceMismatches: { count: 0, truncated: false, items: [] },
        stalePendingRefunds: { count: 0, truncated: false, items: [] },
      },
    };
    const paymentsCsv = paymentsReportCsv(payments);
    expect(paymentsCsv).toContain('payments,cod/order/paid,3,1700.00');
    expect(paymentsCsv).toContain('summary,net_collected,,1600.00');
    expect(reportCsvFilename('overview', '2026-12-01', '2026-12-14')).toBe(
      'overview-report-2026-12-01-to-2026-12-14.csv',
    );
  });
});

describe('platform i18n coverage en+ne', () => {
  it('has labels, states and validation keys in both locales', () => {
    for (const dictionary of [dictionaries.en, dictionaries.ne]) {
      const platform = dictionary.console.platform;
      for (const definition of SETTING_DEFINITIONS) {
        const entry = platform.settings.key[definition.key as keyof typeof platform.settings.key];
        expect(entry.label).toBeTruthy();
        expect(entry.help).toBeTruthy();
      }
      for (const group of SETTING_GROUPS) {
        expect(platform.settings.groups[group]).toBeTruthy();
      }
      for (const state of BANNER_STATES) {
        expect(platform.banners.state[state]).toBeTruthy();
      }
      for (const linkType of BANNER_LINK_TYPES) {
        expect(platform.banners.linkTypeOption[linkType]).toBeTruthy();
      }
      expect(platform.categories.confirmDeactivateHelp).toBeTruthy();
      expect(platform.banners.confirmDeleteHelp).toBeTruthy();
      expect(platform.settings.confirmMaintenanceOnHelp).toBeTruthy();
      expect(platform.settings.confirmCodOffHelp).toBeTruthy();
      expect(platform.settings.unknownHelp).toBeTruthy();
      expect(platform.audit.subtitle).toBeTruthy();
      expect(platform.reports.overview.gmvHelp).toBeTruthy();
      expect(platform.reports.payments.noFindings).toBeTruthy();
      for (const key of ['nameRequired', 'slugInvalid', 'sortInvalid', 'parentInvalid'] as const) {
        expect(platform.categories.validation[key]).toBeTruthy();
      }
      for (const key of ['numberInvalid', 'phoneInvalid', 'versionInvalid'] as const) {
        expect(platform.settings.validation[key]).toBeTruthy();
      }
    }
  });
});
