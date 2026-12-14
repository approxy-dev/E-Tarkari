import type { ApiSchema } from '@etarkari/shared/api-types';
import { normalizeNepaliPhone } from '@etarkari/shared/constants';
import { toAsciiDigits } from '@etarkari/shared/i18n';
import { isValidSlug } from './store';
import {
  addDays,
  instantToKathmanduInput,
  isCalendarDay,
  kathmanduDay,
  kathmanduInputToInstant,
  rangeDayCount,
} from './store-money';

/**
 * Platform-admin logic (T9.08): categories, banners, platform
 * settings, the audit-log browser and the admin reports, kept out of
 * the components so the rules mirror the API (T3.05 categories,
 * T7.03 banners, T7.02 settings, T7.05 audit, T5.09/T7.08 reports)
 * and are unit-tested without a DOM.
 *
 * Settings forms are generated from a typed registry that mirrors
 * the API allowlist (`admin-settings.rules.ts` catalog + the
 * per-key Zod bounds in `admin-settings.schema.ts`): the API read
 * returns key/value/default/description but no type metadata, so
 * the control type and bounds live here, pinned by tests. A key the
 * API returns that this registry does not know renders read-only
 * with an explanation — never raw JSON, never a crash. A registry
 * key the API stops returning simply does not render.
 *
 * Money/percent values are decimal strings while typing and are
 * refused, never rounded, past their precision; Devanagari digits
 * fold to ASCII in every numeric input.
 */

export type Category = ApiSchema<'CategoryResponse'>;
export type CreateCategoryBody = ApiSchema<'CreateCategoryBody'>;
export type UpdateCategoryBody = ApiSchema<'UpdateCategoryBody'>;
export type Banner = ApiSchema<'BannerResponse'>;
export type CreateBannerBody = ApiSchema<'CreateBannerBody'>;
export type UpdateBannerBody = ApiSchema<'UpdateBannerBody'>;
export type PlatformSetting = ApiSchema<'PlatformSetting'>;
export type SettingValue = PlatformSetting['value'];
export type UpdateSettingsBody = ApiSchema<'UpdatePlatformSettingsBody'>;
export type AuditEntry = ApiSchema<'AuditEntry'>;
export type OverviewReport = ApiSchema<'AdminOverviewReport'>;
export type RidersReport = ApiSchema<'AdminRidersReport'>;
export type PaymentsReport = ApiSchema<'PaymentsReport'>;

export type BannerLinkType = Banner['linkType'];
export type BannerState = Banner['state'];

export const BANNER_LINK_TYPES: readonly BannerLinkType[] = [
  'none',
  'product',
  'category',
  'store',
  'offer',
  'url',
];
export const BANNER_STATES: readonly BannerState[] = ['live', 'scheduled', 'expired', 'inactive'];

/** The API caps the category tree at three levels (root → child → grandchild). */
export const MAX_CATEGORY_DEPTH = 3;

// ---- categories -----------------------------------------------------------------

export interface CategoryNode {
  category: Category;
  /** 1-based depth (root = 1). */
  depth: number;
  children: CategoryNode[];
}

/**
 * Builds the tree from the flat admin list. Siblings keep the API's
 * order (`sortOrder`, then `nameEn`, then `id`) — the list arrives
 * in that order, so children are appended, never re-sorted. A row
 * whose parent is missing from the list (should not happen; the
 * admin list is whole) surfaces as a root rather than vanishing.
 */
export function buildCategoryTree(categories: readonly Category[]): CategoryNode[] {
  const nodes = new Map<string, CategoryNode>();
  for (const category of categories) {
    nodes.set(category.id, { category, depth: 1, children: [] });
  }
  const roots: CategoryNode[] = [];
  for (const category of categories) {
    const node = nodes.get(category.id);
    if (node === undefined) continue;
    const parent = category.parentId === null ? undefined : nodes.get(category.parentId);
    if (parent === undefined) {
      roots.push(node);
    } else {
      parent.children.push(node);
    }
  }
  const setDepth = (node: CategoryNode, depth: number) => {
    node.depth = depth;
    for (const child of node.children) setDepth(child, depth + 1);
  };
  for (const root of roots) setDepth(root, 1);
  return roots;
}

/** Depth-first flattening for rendering, parents before children. */
export function flattenCategoryTree(roots: readonly CategoryNode[]): CategoryNode[] {
  const out: CategoryNode[] = [];
  const walk = (node: CategoryNode) => {
    out.push(node);
    for (const child of node.children) walk(child);
  };
  for (const root of roots) walk(root);
  return out;
}

/** Ids of a category's whole subtree, itself included. */
export function categorySubtreeIds(categories: readonly Category[], rootId: string): Set<string> {
  const childrenOf = new Map<string, string[]>();
  for (const category of categories) {
    if (category.parentId === null) continue;
    const siblings = childrenOf.get(category.parentId) ?? [];
    siblings.push(category.id);
    childrenOf.set(category.parentId, siblings);
  }
  const out = new Set<string>();
  const walk = (id: string) => {
    if (out.has(id)) return;
    out.add(id);
    for (const child of childrenOf.get(id) ?? []) walk(child);
  };
  walk(rootId);
  return out;
}

/** Height of the subtree rooted at `rootId` (a leaf is 1). */
export function categorySubtreeHeight(categories: readonly Category[], rootId: string): number {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const depthOf = (id: string, seen: Set<string>): number => {
    if (seen.has(id)) return 0;
    seen.add(id);
    let height = 1;
    for (const category of categories) {
      if (category.parentId === id) {
        height = Math.max(height, 1 + depthOf(category.id, seen));
      }
    }
    return height;
  };
  return byId.has(rootId) ? depthOf(rootId, new Set()) : 0;
}

/** Depth (1-based) of one category in the flat list, or null if absent. */
export function categoryDepth(categories: readonly Category[], id: string): number | null {
  const byId = new Map(categories.map((category) => [category.id, category]));
  let current = byId.get(id);
  if (current === undefined) return null;
  let depth = 1;
  const seen = new Set<string>([id]);
  while (current.parentId !== null) {
    const parent = byId.get(current.parentId);
    if (parent === undefined || seen.has(parent.id)) break;
    seen.add(parent.id);
    depth += 1;
    current = parent;
  }
  return depth;
}

/**
 * Whether `parentId` may parent the category being edited (`null`
 * editingId = creating). Mirrors the API: no self/descendant parent
 * (`category_cycle`) and the moved subtree must still fit within
 * three levels (`category_depth_exceeded`). The parent picker only
 * offers parents this accepts; the API re-judges either way.
 */
export function canParentCategory(
  categories: readonly Category[],
  editingId: string | null,
  parentId: string | null,
): boolean {
  if (parentId === null) return true;
  const parentDepth = categoryDepth(categories, parentId);
  if (parentDepth === null) return false;
  const subtreeHeight = editingId === null ? 1 : categorySubtreeHeight(categories, editingId);
  if (parentDepth + subtreeHeight > MAX_CATEGORY_DEPTH) return false;
  if (editingId !== null && categorySubtreeIds(categories, editingId).has(parentId)) {
    return false;
  }
  return true;
}

/** Parent-picker options: every category the API would accept, in tree order. */
export function categoryParentOptions(
  categories: readonly Category[],
  editingId: string | null,
): CategoryNode[] {
  return flattenCategoryTree(buildCategoryTree(categories)).filter((node) =>
    canParentCategory(categories, editingId, node.category.id),
  );
}

export interface CategoryDraft {
  nameEn: string;
  nameNe: string;
  /** '' = derive from the English name (create) / leave unchanged (edit sends it back). */
  slug: string;
  parentId: string | null;
  /** '' = append after siblings (create) / current value (edit). */
  sortOrder: string;
  isActive: boolean;
  /** Attached image fileKey, or null for none. */
  imageFileKey: string | null;
  /** System default-image slug, or null when an own photo/none. */
  defaultImage: string | null;
  /** Preview URL for the attached image (local object URL or API URL). */
  imagePreview: string | null;
}

export function emptyCategoryDraft(parentId: string | null = null): CategoryDraft {
  return {
    nameEn: '',
    nameNe: '',
    slug: '',
    parentId,
    sortOrder: '',
    isActive: true,
    imageFileKey: null,
    defaultImage: null,
    imagePreview: null,
  };
}

export function categoryDraftFrom(category: Category): CategoryDraft {
  return {
    nameEn: category.nameEn,
    nameNe: category.nameNe,
    slug: category.slug,
    parentId: category.parentId,
    sortOrder: String(category.sortOrder),
    isActive: category.isActive,
    imageFileKey: category.imageFileKey,
    defaultImage: category.defaultImage,
    imagePreview: category.imageUrl,
  };
}

export type CategoryFieldErrors = Partial<
  Record<'nameEn' | 'nameNe' | 'slug' | 'sortOrder' | 'parentId', string>
>;

/** Client mirror of the category schemas (names 1–100, slug shape, sort 0–100000). */
export function validateCategoryDraft(
  draft: CategoryDraft,
  categories: readonly Category[],
  editingId: string | null,
): CategoryFieldErrors {
  const errors: CategoryFieldErrors = {};
  if (draft.nameEn.trim() === '' || draft.nameEn.trim().length > 100) {
    errors.nameEn = 'nameRequired';
  }
  if (draft.nameNe.trim() === '' || draft.nameNe.trim().length > 100) {
    errors.nameNe = 'nameRequired';
  }
  const slug = draft.slug.trim();
  if (slug !== '' && !isValidSlug(slug)) errors.slug = 'slugInvalid';
  const sort = toAsciiDigits(draft.sortOrder).trim();
  if (sort !== '' && (!/^\d{1,6}$/.test(sort) || Number(sort) > 100_000)) {
    errors.sortOrder = 'sortInvalid';
  }
  if (!canParentCategory(categories, editingId, draft.parentId)) {
    errors.parentId = 'parentInvalid';
  }
  return errors;
}

export function buildCreateCategoryBody(draft: CategoryDraft): CreateCategoryBody {
  const body: CreateCategoryBody = {
    nameEn: draft.nameEn.trim(),
    nameNe: draft.nameNe.trim(),
    parentId: draft.parentId,
    isActive: draft.isActive,
    imageFileKey: draft.imageFileKey,
    defaultImage: draft.defaultImage,
  };
  const slug = draft.slug.trim();
  if (slug !== '') body.slug = slug;
  const sort = toAsciiDigits(draft.sortOrder).trim();
  if (sort !== '') body.sortOrder = Number(sort);
  return body;
}

/** Only changed fields cross the wire (PATCH requires at least one). */
export function buildUpdateCategoryBody(
  draft: CategoryDraft,
  category: Category,
): UpdateCategoryBody {
  const body: UpdateCategoryBody = {};
  if (draft.nameEn.trim() !== category.nameEn) body.nameEn = draft.nameEn.trim();
  if (draft.nameNe.trim() !== category.nameNe) body.nameNe = draft.nameNe.trim();
  const slug = draft.slug.trim();
  if (slug !== '' && slug !== category.slug) body.slug = slug;
  if (draft.parentId !== category.parentId) body.parentId = draft.parentId;
  const sort = toAsciiDigits(draft.sortOrder).trim();
  if (sort !== '' && Number(sort) !== category.sortOrder) body.sortOrder = Number(sort);
  if (draft.isActive !== category.isActive) body.isActive = draft.isActive;
  if (draft.imageFileKey !== category.imageFileKey) body.imageFileKey = draft.imageFileKey;
  if (draft.defaultImage !== category.defaultImage) body.defaultImage = draft.defaultImage;
  return body;
}

// ---- banners --------------------------------------------------------------------

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Mirror of the API's https-only banner URL rule (`banners.rules.ts`). */
export function isHttpsBannerUrl(value: string): boolean {
  if (value.length === 0 || value.length > 2048) return false;
  if (/\s/.test(value)) return false;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  return (
    parsed.protocol === 'https:' &&
    parsed.hostname.length > 0 &&
    parsed.username === '' &&
    parsed.password === ''
  );
}

export interface BannerDraft {
  titleEn: string;
  titleNe: string;
  /** Confirmed `banner_image` upload id for a new/replacement image, else null. */
  imageUploadId: string | null;
  imagePreview: string | null;
  linkType: BannerLinkType;
  /** '' for `none`; a UUID for entity types; an https URL for `url`. */
  linkTarget: string;
  /** '' = append after current banners (create) / current value (edit). */
  sortOrder: string;
  /** Kathmandu `datetime-local` values; '' = open bound. */
  startsAt: string;
  endsAt: string;
  isActive: boolean;
}

export function emptyBannerDraft(): BannerDraft {
  return {
    titleEn: '',
    titleNe: '',
    imageUploadId: null,
    imagePreview: null,
    linkType: 'none',
    linkTarget: '',
    sortOrder: '',
    startsAt: '',
    endsAt: '',
    isActive: true,
  };
}

export function bannerDraftFrom(banner: Banner): BannerDraft {
  return {
    titleEn: banner.titleEn,
    titleNe: banner.titleNe,
    imageUploadId: null,
    imagePreview: banner.imageUrl,
    linkType: banner.linkType,
    linkTarget: banner.linkTarget ?? '',
    sortOrder: String(banner.sortOrder),
    startsAt: banner.startsAt === null ? '' : instantToKathmanduInput(banner.startsAt),
    endsAt: banner.endsAt === null ? '' : instantToKathmanduInput(banner.endsAt),
    isActive: banner.isActive,
  };
}

export type BannerFieldErrors = Partial<
  Record<
    'titleEn' | 'titleNe' | 'image' | 'linkTarget' | 'sortOrder' | 'startsAt' | 'endsAt',
    string
  >
>;

/** Client mirror of the banner schemas (titles 1–150, link pair, window, sort bounds). */
export function validateBannerDraft(
  draft: BannerDraft,
  mode: 'create' | 'edit',
): BannerFieldErrors {
  const errors: BannerFieldErrors = {};
  if (draft.titleEn.trim() === '' || draft.titleEn.trim().length > 150) {
    errors.titleEn = 'titleRequired';
  }
  if (draft.titleNe.trim() === '' || draft.titleNe.trim().length > 150) {
    errors.titleNe = 'titleRequired';
  }
  if (mode === 'create' && draft.imageUploadId === null) errors.image = 'imageRequired';
  const target = draft.linkTarget.trim();
  if (draft.linkType === 'url') {
    if (!isHttpsBannerUrl(target)) errors.linkTarget = 'linkUrlInvalid';
  } else if (draft.linkType !== 'none') {
    if (!UUID_SHAPE.test(target)) errors.linkTarget = 'linkTargetInvalid';
  }
  const sort = toAsciiDigits(draft.sortOrder).trim();
  if (sort !== '' && (!/^-?\d{1,6}$/.test(sort) || Math.abs(Number(sort)) > 100_000)) {
    errors.sortOrder = 'sortInvalid';
  }
  const starts = draft.startsAt === '' ? null : kathmanduInputToInstant(draft.startsAt);
  const ends = draft.endsAt === '' ? null : kathmanduInputToInstant(draft.endsAt);
  if (draft.startsAt !== '' && starts === null) errors.startsAt = 'windowInvalid';
  if (draft.endsAt !== '' && ends === null) errors.endsAt = 'windowInvalid';
  if (starts !== null && ends !== null && Date.parse(ends) <= Date.parse(starts)) {
    errors.endsAt = 'windowInvalid';
  }
  return errors;
}

function bannerWindow(draft: BannerDraft): { startsAt: string | null; endsAt: string | null } {
  return {
    startsAt: draft.startsAt === '' ? null : kathmanduInputToInstant(draft.startsAt),
    endsAt: draft.endsAt === '' ? null : kathmanduInputToInstant(draft.endsAt),
  };
}

export function buildCreateBannerBody(draft: BannerDraft): CreateBannerBody {
  const body: CreateBannerBody = {
    titleEn: draft.titleEn.trim(),
    titleNe: draft.titleNe.trim(),
    // Validated non-null before this is called.
    imageUploadId: draft.imageUploadId ?? '',
    linkType: draft.linkType,
    linkTarget: draft.linkType === 'none' ? null : draft.linkTarget.trim(),
    ...bannerWindow(draft),
    isActive: draft.isActive,
  };
  const sort = toAsciiDigits(draft.sortOrder).trim();
  if (sort !== '') body.sortOrder = Number(sort);
  return body;
}

/**
 * Only changed fields cross the wire; the link pair always travels
 * together when either half changed, because the API judges the
 * merged pair and a half-pair patch against an incompatible stored
 * half is a 422 the form can avoid by construction.
 */
export function buildUpdateBannerBody(draft: BannerDraft, banner: Banner): UpdateBannerBody {
  const body: UpdateBannerBody = {};
  if (draft.titleEn.trim() !== banner.titleEn) body.titleEn = draft.titleEn.trim();
  if (draft.titleNe.trim() !== banner.titleNe) body.titleNe = draft.titleNe.trim();
  if (draft.imageUploadId !== null) body.imageUploadId = draft.imageUploadId;
  const target = draft.linkType === 'none' ? null : draft.linkTarget.trim();
  if (draft.linkType !== banner.linkType || target !== banner.linkTarget) {
    body.linkType = draft.linkType;
    body.linkTarget = target;
  }
  const sort = toAsciiDigits(draft.sortOrder).trim();
  if (sort !== '' && Number(sort) !== banner.sortOrder) body.sortOrder = Number(sort);
  const window = bannerWindow(draft);
  if (!sameInstant(window.startsAt, banner.startsAt)) body.startsAt = window.startsAt;
  if (!sameInstant(window.endsAt, banner.endsAt)) body.endsAt = window.endsAt;
  if (draft.isActive !== banner.isActive) body.isActive = draft.isActive;
  return body;
}

function sameInstant(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  return Date.parse(a) === Date.parse(b);
}

// ---- platform settings ------------------------------------------------------------

export type SettingGroup = 'availability' | 'money' | 'operations' | 'app';

export type SettingControl =
  | { kind: 'boolean'; dangerous?: 'maintenance' | 'cod' }
  | { kind: 'percent'; min: number; max: number; maxDecimals: number }
  | { kind: 'integer'; min: number; max: number }
  | { kind: 'phone' }
  | { kind: 'enum'; options: readonly string[] }
  | { kind: 'versionPair' };

export interface SettingDefinition {
  key: string;
  group: SettingGroup;
  control: SettingControl;
}

/**
 * The allowlist mirror, in the API catalog's order. Bounds are the
 * per-key Zod schemas': commission percents 0–100 with ≤2 decimals
 * (copied into NUMERIC(5,2)); weight tolerance 0–50 (the API sets
 * no precision cap; the weighing consumer judges milli-percent, so
 * the form allows 3 decimals and refuses a fourth it would round); accept timeout
 * 5–1440 min; dispatch radius 100–50000 m; stale-ready alert
 * 5–240 min; support phone a Nepali mobile or '' to clear;
 * default language en/ne; min app version a dotted triple per
 * platform, both together.
 */
export const SETTING_DEFINITIONS: readonly SettingDefinition[] = [
  {
    key: 'cod_enabled',
    group: 'availability',
    control: { kind: 'boolean', dangerous: 'cod' },
  },
  {
    key: 'maintenance_mode',
    group: 'availability',
    control: { kind: 'boolean', dangerous: 'maintenance' },
  },
  {
    key: 'default_store_commission_pct',
    group: 'money',
    control: { kind: 'percent', min: 0, max: 100, maxDecimals: 2 },
  },
  {
    key: 'default_rider_commission_pct',
    group: 'money',
    control: { kind: 'percent', min: 0, max: 100, maxDecimals: 2 },
  },
  {
    key: 'weight_tolerance_pct',
    group: 'operations',
    control: { kind: 'percent', min: 0, max: 50, maxDecimals: 3 },
  },
  {
    key: 'order_accept_timeout_minutes',
    group: 'operations',
    control: { kind: 'integer', min: 5, max: 1440 },
  },
  {
    key: 'dispatch_radius_m',
    group: 'operations',
    control: { kind: 'integer', min: 100, max: 50_000 },
  },
  {
    key: 'stale_ready_order_alert_minutes',
    group: 'operations',
    control: { kind: 'integer', min: 5, max: 240 },
  },
  { key: 'support_phone', group: 'app', control: { kind: 'phone' } },
  {
    key: 'default_language',
    group: 'app',
    control: { kind: 'enum', options: ['en', 'ne'] },
  },
  { key: 'min_app_version', group: 'app', control: { kind: 'versionPair' } },
];

export const SETTING_GROUPS: readonly SettingGroup[] = [
  'availability',
  'money',
  'operations',
  'app',
];

export function settingDefinition(key: string): SettingDefinition | null {
  return SETTING_DEFINITIONS.find((definition) => definition.key === key) ?? null;
}

/** Keys the API returned that the registry does not know (rendered read-only). */
export function unknownSettingKeys(settings: readonly PlatformSetting[]): string[] {
  return settings.map((setting) => setting.key).filter((key) => settingDefinition(key) === null);
}

/** Registry keys the API did not return (a coverage drift the tests pin). */
export function missingSettingKeys(settings: readonly PlatformSetting[]): string[] {
  const present = new Set(settings.map((setting) => setting.key));
  return SETTING_DEFINITIONS.map((definition) => definition.key).filter((key) => !present.has(key));
}

/** Structural equality for setting values (object key order aside). */
export function settingValuesEqual(a: SettingValue, b: SettingValue): boolean {
  return canonicalSetting(a) === canonicalSetting(b);
}

function canonicalSetting(value: SettingValue): string {
  if (typeof value === 'object') {
    return `{android:${JSON.stringify(value.android)},ios:${JSON.stringify(value.ios)}}`;
  }
  return JSON.stringify(value);
}

/**
 * One setting's editable draft, as strings/booleans the controls
 * bind to. `text` carries percent/integer/phone/enum input;
 * `android`/`ios` carry the version pair.
 */
export interface SettingDraft {
  bool: boolean;
  text: string;
  android: string;
  ios: string;
}

export function settingDraftFrom(value: SettingValue): SettingDraft {
  if (typeof value === 'boolean') return { bool: value, text: '', android: '', ios: '' };
  if (typeof value === 'object') {
    return { bool: false, text: '', android: value.android, ios: value.ios };
  }
  return { bool: false, text: String(value), android: '', ios: '' };
}

export type SettingParse =
  | { ok: true; value: SettingValue }
  | { ok: false; error: 'numberInvalid' | 'phoneInvalid' | 'versionInvalid' | 'enumInvalid' };

/**
 * Judges one draft against its registry bounds, mirroring the API
 * schema: percent/integer input folds Devanagari digits, refuses
 * extra decimals rather than rounding, and must sit inside the
 * bounds; the phone normalises to E.164 ('' clears); versions are
 * dotted triples.
 */
export function parseSettingDraft(
  definition: SettingDefinition,
  draft: SettingDraft,
): SettingParse {
  const control = definition.control;
  switch (control.kind) {
    case 'boolean':
      return { ok: true, value: draft.bool };
    case 'percent': {
      const text = toAsciiDigits(draft.text).trim();
      const pattern = new RegExp(`^\\d{1,3}(\\.\\d{1,${control.maxDecimals}})?$`);
      if (!pattern.test(text)) return { ok: false, error: 'numberInvalid' };
      const value = Number(text);
      if (value < control.min || value > control.max) {
        return { ok: false, error: 'numberInvalid' };
      }
      return { ok: true, value };
    }
    case 'integer': {
      const text = toAsciiDigits(draft.text).trim();
      if (!/^\d{1,6}$/.test(text)) return { ok: false, error: 'numberInvalid' };
      const value = Number(text);
      if (value < control.min || value > control.max) {
        return { ok: false, error: 'numberInvalid' };
      }
      return { ok: true, value };
    }
    case 'phone': {
      const text = toAsciiDigits(draft.text).trim();
      if (text === '') return { ok: true, value: '' };
      const normalized = normalizeNepaliPhone(text);
      return normalized === null
        ? { ok: false, error: 'phoneInvalid' }
        : { ok: true, value: normalized };
    }
    case 'enum': {
      return control.options.includes(draft.text)
        ? { ok: true, value: draft.text }
        : { ok: false, error: 'enumInvalid' };
    }
    case 'versionPair': {
      const android = toAsciiDigits(draft.android).trim();
      const ios = toAsciiDigits(draft.ios).trim();
      if (!/^\d+\.\d+\.\d+$/.test(android) || !/^\d+\.\d+\.\d+$/.test(ios)) {
        return { ok: false, error: 'versionInvalid' };
      }
      return { ok: true, value: { android, ios } };
    }
  }
}

/**
 * The PATCH body for one setting save: exactly one key, so a
 * dangerous toggle's confirm covers exactly what changes. The API
 * judges the whole map all-or-nothing; one key keeps the audit row
 * and the confirm honest.
 */
export function buildSettingsPatch(key: string, value: SettingValue): UpdateSettingsBody {
  return { [key]: value } as UpdateSettingsBody;
}

/** Display form of a stored value for read-only/unknown rendering. */
export function formatSettingValue(value: SettingValue): string {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'object') return `Android ${value.android} · iOS ${value.ios}`;
  return String(value);
}

// ---- audit browser ------------------------------------------------------------------

/**
 * The audit filter vocabularies, mirrored from the API's closed
 * allowlists (`audit-browsing.rules.ts`: catalog actions/entity
 * types plus the DB-trigger spellings). An unknown filter value is
 * a 422 server-side, so the selects only offer these.
 */
export const AUDIT_ENTITY_TYPES: readonly string[] = [
  'assignment',
  'banner',
  'batch',
  'category',
  'inventory',
  'offer',
  'offers',
  'order',
  'payment',
  'payout',
  'platform_settings',
  'product',
  'product_variants',
  'refund',
  'return',
  'review',
  'rider',
  'rider_payouts',
  'riders',
  'session',
  'settings',
  'settlement',
  'store',
  'store_payouts',
  'stores',
  'support',
  'upload',
  'user',
  'users',
  'variant',
];

export const AUDIT_ACTIONS: readonly string[] = [
  'assignment.accept',
  'assignment.expire',
  'assignment.offer',
  'assignment.reject',
  'auth.admin_created',
  'auth.login',
  'auth.login_blocked',
  'auth.login_failed',
  'auth.logout',
  'auth.logout_all',
  'auth.mfa_enrolled',
  'auth.password_change',
  'auth.password_reset',
  'auth.recovery_code_used',
  'auth.refresh_reuse',
  'banner.create',
  'banner.delete',
  'banner.update',
  'batch.create',
  'batch.expire',
  'batch.update',
  'category.create',
  'category.deactivate',
  'category.update',
  'cod.remit',
  'inventory.threshold_update',
  'offer.approve',
  'offer.reject',
  'offer.update',
  'offers.insert',
  'offers.update',
  'order.accept',
  'order.auto_cancel',
  'order.cancel',
  'order.deliver',
  'order.delivery_code_verify',
  'order.delivery_failure_confirm',
  'order.delivery_failure_report',
  'order.drop',
  'order.pickup',
  'order.place',
  'order.preparing',
  'order.ready',
  'order.reject',
  'order.reorder',
  'order.report_issue',
  'order.weigh',
  'payment.initiate',
  'payment.webhook',
  'payout.process',
  'payout.reject',
  'payout.request',
  'platform_settings.insert',
  'platform_settings.update',
  'product.create',
  'product.delete',
  'product.update',
  'product_variants.update',
  'refund.fail',
  'refund.process',
  'return.approve',
  'return.complete',
  'return.pickup_schedule',
  'return.receive',
  'return.reject',
  'return.request',
  'review.create',
  'rider.document_review',
  'rider.kyc_approve',
  'rider.kyc_reject',
  'rider.license_expired',
  'rider.offline',
  'rider.online',
  'rider.update',
  'rider_payouts.insert',
  'rider_payouts.update',
  'riders.insert',
  'riders.update',
  'settings.update',
  'settlement.create',
  'settlement.fail',
  'settlement.process',
  'store.approve',
  'store.close',
  'store.hours_update',
  'store.staff_add',
  'store.staff_remove',
  'store.staff_update',
  'store.suspend',
  'store.tier_create',
  'store.tier_delete',
  'store.tier_update',
  'store.update',
  'store.zone_create',
  'store.zone_delete',
  'store.zone_update',
  'store_payouts.insert',
  'store_payouts.update',
  'stores.insert',
  'stores.update',
  'upload.confirm',
  'upload.create',
  'upload.download',
  'user.anonymise',
  'user.delete_account',
  'user.status_change',
  'users.update',
  'variant.create',
  'variant.update',
  'wallet.credit',
  'wallet.topup_initiate',
];

export interface AuditFilters {
  action: string;
  entityType: string;
  entityId: string;
  actorId: string;
  /** Kathmandu calendar days, inclusive in the UI; '' = unbounded. */
  fromDay: string;
  toDay: string;
}

export const EMPTY_AUDIT_FILTERS: AuditFilters = {
  action: '',
  entityType: '',
  entityId: '',
  actorId: '',
  fromDay: '',
  toDay: '',
};

export type AuditFilterError =
  | 'actionUnknown'
  | 'entityTypeUnknown'
  | 'entityIdInvalid'
  | 'actorIdInvalid'
  | 'dateInvalid'
  | 'rangeInverted';

/** Client mirror of the audit query schema's judgements. */
export function validateAuditFilters(filters: AuditFilters): AuditFilterError | null {
  if (filters.action !== '' && !AUDIT_ACTIONS.includes(filters.action)) {
    return 'actionUnknown';
  }
  if (filters.entityType !== '' && !AUDIT_ENTITY_TYPES.includes(filters.entityType)) {
    return 'entityTypeUnknown';
  }
  if (filters.entityId.trim() !== '' && !UUID_SHAPE.test(filters.entityId.trim())) {
    return 'entityIdInvalid';
  }
  if (filters.actorId.trim() !== '' && !UUID_SHAPE.test(filters.actorId.trim())) {
    return 'actorIdInvalid';
  }
  if (filters.fromDay !== '' && !isCalendarDay(filters.fromDay)) return 'dateInvalid';
  if (filters.toDay !== '' && !isCalendarDay(filters.toDay)) return 'dateInvalid';
  if (
    filters.fromDay !== '' &&
    filters.toDay !== '' &&
    rangeDayCount(filters.fromDay, filters.toDay) !== null &&
    (rangeDayCount(filters.fromDay, filters.toDay) ?? 1) < 1
  ) {
    return 'rangeInverted';
  }
  return null;
}

export type AuditListQuery = ApiSchema<'AuditListQuery'>;
export type AuditActionFilter = NonNullable<AuditListQuery['action']>;
export type AuditEntityTypeFilter = NonNullable<AuditListQuery['entityType']>;
export type AuditQuery = AuditListQuery & { limit: number };

/**
 * Builds the typed-client query. The UI's inclusive Kathmandu days
 * become the API's half-open instants: `from` is Kathmandu midnight
 * of the first day, `to` is Kathmandu midnight of the day after the
 * last (exclusive), so adjacent windows tile without overlap.
 */
export function buildAuditQuery(
  filters: AuditFilters,
  cursor: string | null,
  limit: number,
): AuditQuery {
  const query: AuditQuery = { limit };
  // Validated against the vocabularies above before this is called;
  // the casts name that judgement for the typed client.
  if (filters.action !== '') query.action = filters.action as AuditActionFilter;
  if (filters.entityType !== '') {
    query.entityType = filters.entityType as AuditEntityTypeFilter;
  }
  if (filters.entityId.trim() !== '') query.entityId = filters.entityId.trim();
  if (filters.actorId.trim() !== '') query.actorId = filters.actorId.trim();
  if (filters.fromDay !== '') {
    const from = kathmanduInputToInstant(`${filters.fromDay}T00:00`);
    if (from !== null) query.from = from;
  }
  if (filters.toDay !== '') {
    const to = kathmanduInputToInstant(`${addDays(filters.toDay, 1)}T00:00`);
    if (to !== null) query.to = to;
  }
  if (cursor !== null) query.cursor = cursor;
  return query;
}

/**
 * Defence-in-depth rendering of an audit payload: the API already
 * redacts known secret/PII keys on read (T7.05), and the console
 * additionally refuses to render a value under a secret-shaped key
 * if one ever crosses — the same key families the server redacts.
 * Returns display lines, never the raw object.
 */
const SECRET_KEY_PARTS = [
  'password',
  'passwd',
  'secret',
  'token',
  'otp',
  'hash',
  'citizenship',
  'license',
  'licence',
  'account_ref',
  'credential',
  'idempotency',
  'private_key',
  'api_key',
  'recovery_code',
  'delivery_code',
] as const;
const SECRET_EXACT_KEYS = new Set([
  'phone',
  'email',
  'full_name',
  'fullname',
  'address_text',
  'address_text_ne',
  'registration_number',
  'location',
  'home_location',
  'current_location',
  'vehicle_number',
  'kyc_rejection_reason',
  'recipient_phone',
  'code',
  'barcode',
]);
const SECRET_EXEMPT_KEYS = new Set([
  'support_phone',
  'license_expiry',
  'licence_expiry',
  'licenseexpiry',
  'licenceexpiry',
]);

export function isSecretAuditKey(key: string): boolean {
  const normalized = key.toLowerCase();
  if (SECRET_EXEMPT_KEYS.has(normalized)) return false;
  if (SECRET_EXACT_KEYS.has(normalized)) return true;
  return SECRET_KEY_PARTS.some((part) => normalized.includes(part));
}

export interface AuditDataLine {
  key: string;
  value: string;
}

/** Flattens a redacted payload to key/value display lines (depth-bounded). */
export function auditDataLines(
  data: Record<string, unknown> | null,
  redactedLabel: string,
): AuditDataLine[] {
  if (data === null) return [];
  const lines: AuditDataLine[] = [];
  const walk = (prefix: string, value: unknown, depth: number) => {
    if (depth > 6) {
      lines.push({ key: prefix, value: redactedLabel });
      return;
    }
    if (Array.isArray(value)) {
      if (value.length === 0) {
        lines.push({ key: prefix, value: '[]' });
        return;
      }
      value.forEach((entry, index) => walk(`${prefix}[${index}]`, entry, depth + 1));
      return;
    }
    if (typeof value === 'object' && value !== null) {
      const entries = Object.entries(value as Record<string, unknown>);
      if (entries.length === 0) {
        lines.push({ key: prefix, value: '{}' });
        return;
      }
      for (const [key, entry] of entries) {
        const path = prefix === '' ? key : `${prefix}.${key}`;
        if (isSecretAuditKey(key)) {
          lines.push({ key: path, value: redactedLabel });
        } else {
          walk(path, entry, depth + 1);
        }
      }
      return;
    }
    lines.push({ key: prefix, value: value === null ? 'null' : String(value) });
  };
  walk('', data, 0);
  return lines;
}

// ---- reports ------------------------------------------------------------------------

/** The reports' span cap, shared with the sales report (366 Kathmandu days). */
export const MAX_REPORT_RANGE_DAYS = 366;

export type ReportRangeError = 'dateInvalid' | 'rangeInverted' | 'rangeTooLong';

/** Client mirror of the report range schema (T5.09/T7.08). */
export function validateReportRange(from: string, to: string): ReportRangeError | null {
  const days = rangeDayCount(from, to);
  if (days === null) return 'dateInvalid';
  if (days < 1) return 'rangeInverted';
  if (days > MAX_REPORT_RANGE_DAYS) return 'rangeTooLong';
  return null;
}

/** Default range: the last 30 Kathmandu days ending today (the API default). */
export function defaultReportRange(now: Date = new Date()): { from: string; to: string } {
  const to = kathmanduDay(now);
  return { from: addDays(to, -29), to };
}

export function reportPresetRange(
  preset: 'last7' | 'last30' | 'last90',
  now: Date = new Date(),
): { from: string; to: string } {
  const to = kathmanduDay(now);
  const span = preset === 'last7' ? 6 : preset === 'last30' ? 29 : 89;
  return { from: addDays(to, -span), to };
}

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function csv(lines: string[][]): string {
  return `${lines.map((line) => line.map(csvCell).join(',')).join('\n')}\n`;
}

/** Client CSV of the already-fetched overview rows (no export endpoint). */
export function overviewReportCsv(report: OverviewReport): string {
  const lines: string[][] = [
    ['section', 'key', 'count', 'amount_npr'],
    ['range', `${report.from}_to_${report.to}`, '', ''],
    ['totals', 'total_orders_placed', String(report.totalOrders), ''],
    ['totals', 'cancellation_rate_pct', '', report.cancellationRatePct],
    ['totals', 'delivered_orders', String(report.deliveredOrders), ''],
    ['totals', 'gmv', '', report.gmv],
    ['totals', 'average_order_value', '', report.averageOrderValue],
    ['totals', 'commission_earned', '', report.commissionEarned],
    ['totals', 'delivery_margin', '', report.deliveryMargin],
    [
      'totals',
      'refunds_processed',
      String(report.refundsProcessed.count),
      report.refundsProcessed.amount,
    ],
    ['totals', 'new_users', String(report.newUsersTotal), ''],
    ['totals', 'new_stores', String(report.newStores), ''],
    ['totals', 'new_riders', String(report.newRiders), ''],
  ];
  for (const row of report.ordersByStatus) {
    lines.push(['orders_by_status', row.status, String(row.count), '']);
  }
  for (const row of report.newUsersByRole) {
    lines.push(['new_users_by_role', row.role, String(row.count), '']);
  }
  return csv(lines);
}

export function ridersReportCsv(report: RidersReport): string {
  const lines: string[][] = [
    ['rider_id', 'deliveries', 'earnings_npr', 'cod_outstanding_npr'],
    ...report.riders.map((row) => [
      row.riderId,
      String(row.deliveries),
      row.earnings,
      row.codOutstanding,
    ]),
    [
      `total_${report.from}_to_${report.to}`,
      String(report.summary.deliveries),
      report.summary.earnings,
      report.summary.codOutstanding,
    ],
  ];
  return csv(lines);
}

export function paymentsReportCsv(report: PaymentsReport): string {
  const lines: string[][] = [['section', 'key', 'count', 'amount_npr']];
  for (const row of report.payments) {
    lines.push([
      'payments',
      `${row.method}/${row.purpose}/${row.status}`,
      String(row.count),
      row.amount,
    ]);
  }
  for (const row of report.refunds) {
    lines.push(['refunds', row.status, String(row.count), row.amount]);
  }
  for (const row of report.walletMovements) {
    lines.push(['wallet_credits', row.reason, String(row.count), row.credits]);
    lines.push(['wallet_debits', row.reason, String(row.count), row.debits]);
    lines.push(['wallet_net', row.reason, String(row.count), row.net]);
  }
  const summary = report.summary;
  lines.push(['summary', 'order_payments_collected', '', summary.orderPaymentsCollected]);
  lines.push(['summary', 'wallet_topups_collected', '', summary.walletTopupsCollected]);
  lines.push(['summary', 'refunds_processed', '', summary.refundsProcessed]);
  lines.push(['summary', 'net_collected', '', summary.netCollected]);
  lines.push([
    'summary_current',
    'pending_refunds',
    String(summary.pendingRefundCount),
    summary.pendingRefundAmount,
  ]);
  lines.push([
    'summary_current',
    'wallet_balance_total',
    String(summary.walletCount),
    summary.walletBalanceTotal,
  ]);
  lines.push([
    'reconciliation_current',
    'total_findings',
    String(report.reconciliation.totalFindings),
    '',
  ]);
  return csv(lines);
}

export function reportCsvFilename(
  kind: 'overview' | 'riders' | 'payments',
  from: string,
  to: string,
): string {
  return `${kind}-report-${from}-to-${to}.csv`;
}
