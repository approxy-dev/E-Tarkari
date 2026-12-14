/**
 * System default-image library (Boss request, 2026-12-15).
 *
 * Store owners often have no photo of an item. The system ships a
 * curated library of good-looking default images — vegetables, fruits,
 * categories, store banner/logo — that an owner (or admin) can pick by
 * item name instead of uploading. Uploading/capturing their own real
 * photo stays available and always wins when chosen; a default is only
 * stored when explicitly selected.
 *
 * This manifest is the single source of truth: the public list
 * endpoint serves it, the file route only serves files named here
 * (allowlist, never a directory listing), and product/category/store
 * writes validate a chosen `defaultImage` slug against it — arbitrary
 * URLs/paths are rejected. The stored value in the existing
 * `image_url`/`logo_url`/`banner_url` columns is the relative path
 * `/api/v1/default-images/<kind>/<slug>.webp`, which clients resolve
 * against the API origin exactly like an uploaded image URL.
 *
 * Assets live in `apps/api/assets/default-images/<kind>/<slug>.webp`
 * (sliced from generated sheets, 800×800 WebP; banner 1600×600).
 * Adding an image = add the file + one row here; a unit test asserts
 * every row's file exists.
 */

export type DefaultImageKind = 'products' | 'categories' | 'store';

export interface DefaultImage {
  slug: string;
  kind: DefaultImageKind;
  nameEn: string;
  nameNe: string;
  /** Search terms: English aliases + romanized Nepali (golbheda, aalu…). */
  keywords: string[];
  /** Relative URL path, resolved by clients against the API origin. */
  url: string;
}

type Row = [slug: string, nameEn: string, nameNe: string, keywords: string];

const PRODUCT_ROWS: Row[] = [
  ['tomato', 'Tomato', 'गोलभेडा', 'golbheda tamatar tomato'],
  ['potato', 'Potato', 'आलु', 'aalu alu potato'],
  ['onion', 'Onion', 'प्याज', 'pyaj pyaz onion'],
  ['cauliflower', 'Cauliflower', 'काउली', 'kauli cauli cauliflower'],
  ['cabbage', 'Cabbage', 'बन्दाकोपी', 'bandakopi banda cabbage'],
  ['spinach', 'Spinach', 'पालुङ्गो', 'palungo spinach saag sag'],
  ['cucumber', 'Cucumber', 'काँक्रो', 'kakro cucumber'],
  ['carrot', 'Carrot', 'गाजर', 'gajar carrot'],
  ['eggplant', 'Eggplant (Brinjal)', 'भान्टा', 'bhanta baingan brinjal eggplant aubergine'],
  ['okra', 'Okra (Lady Finger)', 'भिन्डी', 'bhindi ramtoriya okra ladyfinger'],
  ['green-beans', 'Green Beans', 'सिमी', 'simi beans green beans'],
  ['green-peas', 'Green Peas', 'केराउ', 'kerau matar peas green peas'],
  ['chili', 'Chili', 'खुर्सानी', 'khursani mircha chili chilli pepper'],
  ['garlic', 'Garlic', 'लसुन', 'lasun garlic'],
  ['ginger', 'Ginger', 'अदुवा', 'aduwa ginger'],
  ['pumpkin', 'Pumpkin', 'फर्सी', 'pharsi farsi pumpkin squash'],
  ['bottle-gourd', 'Bottle Gourd', 'लौका', 'lauka lauki bottle gourd'],
  ['bitter-gourd', 'Bitter Gourd', 'तिते करेला', 'tite karela bitter gourd'],
  ['radish', 'Radish', 'मुला', 'mula radish daikon'],
  ['coriander', 'Coriander', 'धनियाँ', 'dhaniya coriander cilantro'],
  ['lemon', 'Lemon', 'कागती', 'kagati nimbu lemon lime'],
  ['banana', 'Banana', 'केरा', 'kera banana'],
  ['apple', 'Apple', 'स्याउ', 'syau seb apple'],
  ['mango', 'Mango', 'आँप', 'aap aamp mango'],
  ['orange', 'Orange', 'सुन्तला', 'suntala orange'],
  ['eggs', 'Eggs', 'अण्डा', 'anda egg eggs'],
  ['milk', 'Milk', 'दुध', 'dudh doodh milk dahi curd'],
];

const CATEGORY_ROWS: Row[] = [
  ['leafy-greens', 'Leafy Greens', 'पाते सागसब्जी', 'saag sag leafy greens spinach'],
  ['root-vegetables', 'Root Vegetables', 'जरा तरकारी', 'aalu mula root vegetables potato'],
  ['gourds-squash', 'Gourds & Squash', 'लौका र फर्सी', 'lauka pharsi gourds squash pumpkin'],
  ['beans-peas', 'Beans & Peas', 'सिमी र केराउ', 'simi kerau beans peas'],
  ['tomato-chili', 'Tomato & Chili', 'गोलभेडा र खुर्सानी', 'golbheda khursani tomato chili'],
  ['fruits', 'Fruits', 'फलफूल', 'phalphul fruits banana apple mango'],
  ['herbs-spices', 'Herbs & Spices', 'जडीबुटी र मसला', 'dhaniya masala herbs spices coriander'],
  ['eggs-dairy', 'Eggs & Dairy', 'अण्डा र दुध', 'anda dudh eggs dairy milk'],
];

const STORE_ROWS: Row[] = [
  [
    'store-banner',
    'Store Banner (Vegetable Stall)',
    'पसल ब्यानर',
    'banner stall market pasal shop cover',
  ],
  ['vegetable-stall', 'Vegetable Stall', 'तरकारी पसल', 'stall market pasal shop vegetables'],
  ['store-logo', 'E-Tarkari Logo Mark', 'इ-तरकारी लोगो', 'logo mark brand etarkari'],
];

function rows(kind: DefaultImageKind, list: Row[]): DefaultImage[] {
  return list.map(([slug, nameEn, nameNe, keywords]) => ({
    slug,
    kind,
    nameEn,
    nameNe,
    keywords: keywords.split(' '),
    url: `/api/v1/default-images/${kind}/${slug}.webp`,
  }));
}

export const DEFAULT_IMAGES: readonly DefaultImage[] = [
  ...rows('products', PRODUCT_ROWS),
  ...rows('categories', CATEGORY_ROWS),
  ...rows('store', STORE_ROWS),
];

const BY_KIND_SLUG = new Map(DEFAULT_IMAGES.map((image) => [`${image.kind}/${image.slug}`, image]));

/**
 * Resolve a client-supplied selection to a manifest entry of the
 * expected kind. Accepts the bare slug (`tomato`) or the qualified
 * form (`products/tomato`); anything else — unknown slug, wrong kind,
 * a URL, a path with `..` — returns null so the caller can 422.
 */
export function findDefaultImage(kind: DefaultImageKind, selection: string): DefaultImage | null {
  const trimmed = selection.trim().toLowerCase();
  const slug = trimmed.startsWith(`${kind}/`) ? trimmed.slice(kind.length + 1) : trimmed;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null;
  return BY_KIND_SLUG.get(`${kind}/${slug}`) ?? null;
}

/** The slug a stored image value refers to, or null when it is not a system default. */
export function defaultImageSlugOf(stored: string | null): string | null {
  if (stored === null) return null;
  const match = /^\/api\/v1\/default-images\/(products|categories|store)\/([a-z0-9-]+)\.webp$/.exec(
    stored,
  );
  if (match === null) return null;
  const [, kind, slug] = match as unknown as [string, DefaultImageKind, string];
  return BY_KIND_SLUG.has(`${kind}/${slug}`) ? slug : null;
}

/** Exact allowlist lookup for the file route: kind + file name, nothing else. */
export function findDefaultImageFile(kind: string, file: string): DefaultImage | null {
  const match = /^([a-z0-9-]+)\.webp$/.exec(file);
  if (match === null) return null;
  return BY_KIND_SLUG.get(`${kind}/${match[1]}`) ?? null;
}
