import type { ApiSchema } from '@etarkari/shared/api-types';
import type { CartLine, CartListItem } from './checkout';
import { milliToQuantity, moneyToPaisa, paisaToMoney, quantityToMilli } from './discovery';

/**
 * Guest cart (production pass A): anonymous shoppers browse home,
 * stores and products and build a cart without an account; login is
 * asked only at checkout. The API cart stays customer-only, so guest
 * lines live on the device (the persistent-store seam on mobile,
 * localStorage on web) as snapshots taken at add time and refreshed from
 * the public product read (`GET /products/:id`) whenever the cart is
 * shown — price, stock and quantity rules are re-judged against the
 * live catalog, never trusted from storage. On login every line is
 * replayed into the server cart (`POST /me/cart/items` increments),
 * so nothing the guest picked is lost; lines the server refuses
 * (stock drained, variant gone) stay stored and retry on the next
 * sign-in instead of vanishing silently.
 *
 * The synthesized `CartListItem` shape lets the existing drawer,
 * cart page and line steppers render guest carts unchanged; the
 * `guest:` id prefix is how mutations know to stay local. Totals are
 * display arithmetic at snapshot prices (the same half-up paisa
 * rounding the server uses) — checkout re-quotes server-side after
 * login, so a stale guest total can never be charged.
 */
export type PublicProductDetail = ApiSchema<'PublicProductDetail'>;

export interface GuestCartSnapshot {
  productNameEn: string;
  productNameNe: string;
  variantNameEn: string;
  variantNameNe: string;
  storeNameEn: string;
  storeNameNe: string;
  storeSlug: string | null;
  storeOpenNow: boolean | null;
  unit: CartLine['unit'];
  /** Effective unit price at last hydration (flash price when live). */
  unitPrice: string;
  /** Unit price when the line was first added (price-change surface). */
  priceAtAdd: string;
  regularPrice: string;
  mrp: string | null;
  imageUrl: string | null;
  minOrderQty: string;
  qtyStep: string;
  maxOrderQty: string | null;
  availableUnits: string;
  allowFractional: boolean;
}

export interface GuestCartLine {
  storeId: string;
  productId: string;
  variantId: string;
  quantity: string;
  addedAt: string;
  snapshot: GuestCartSnapshot;
}

export const GUEST_CART_STORAGE_KEY = 'etarkari.guestCart.v1';
/** Mirrors the server's per-cart line cap spirit; storage stays small. */
export const MAX_GUEST_LINES = 100;

const UNITS: readonly CartLine['unit'][] = ['kg', 'g', 'piece', 'dozen', 'bunch', 'litre', 'pack'];

export function guestLineId(line: Pick<GuestCartLine, 'storeId' | 'variantId'>): string {
  return `guest:${line.storeId}:${line.variantId}`;
}

export function isGuestLineId(id: string): boolean {
  return id.startsWith('guest:');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function decimal(value: unknown): string | null {
  return typeof value === 'string' && quantityToMilli(value) !== null ? value : null;
}

function money(value: unknown): string | null {
  return typeof value === 'string' && moneyToPaisa(value) !== null ? value : null;
}

function parseSnapshot(value: unknown): GuestCartSnapshot | null {
  if (!isRecord(value)) return null;
  const unitPrice = money(value.unitPrice);
  const priceAtAdd = money(value.priceAtAdd);
  const regularPrice = money(value.regularPrice);
  const minOrderQty = decimal(value.minOrderQty);
  const qtyStep = decimal(value.qtyStep);
  const availableUnits = decimal(value.availableUnits);
  if (
    typeof value.productNameEn !== 'string' ||
    typeof value.productNameNe !== 'string' ||
    typeof value.variantNameEn !== 'string' ||
    typeof value.variantNameNe !== 'string' ||
    typeof value.storeNameEn !== 'string' ||
    typeof value.storeNameNe !== 'string' ||
    !UNITS.includes(value.unit as CartLine['unit']) ||
    unitPrice === null ||
    priceAtAdd === null ||
    regularPrice === null ||
    minOrderQty === null ||
    qtyStep === null ||
    availableUnits === null
  ) {
    return null;
  }
  return {
    productNameEn: value.productNameEn,
    productNameNe: value.productNameNe,
    variantNameEn: value.variantNameEn,
    variantNameNe: value.variantNameNe,
    storeNameEn: value.storeNameEn,
    storeNameNe: value.storeNameNe,
    storeSlug: typeof value.storeSlug === 'string' ? value.storeSlug : null,
    storeOpenNow: typeof value.storeOpenNow === 'boolean' ? value.storeOpenNow : null,
    unit: value.unit as CartLine['unit'],
    unitPrice,
    priceAtAdd,
    regularPrice,
    mrp: money(value.mrp),
    imageUrl: typeof value.imageUrl === 'string' ? value.imageUrl : null,
    minOrderQty,
    qtyStep,
    maxOrderQty: decimal(value.maxOrderQty),
    availableUnits,
    allowFractional: value.allowFractional === true,
  };
}

/**
 * Parses the stored guest cart. Anything malformed (older shape,
 * hand-edited storage, another app's key collision) drops line by
 * line — a corrupt entry must never brick the cart or invent a
 * quantity the shopper did not pick.
 */
export function parseGuestCart(raw: string | null): GuestCartLine[] {
  if (raw === null || raw === '') return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const lines: GuestCartLine[] = [];
  const seen = new Set<string>();
  for (const entry of parsed) {
    if (!isRecord(entry)) continue;
    const quantity = decimal(entry.quantity);
    const snapshot = parseSnapshot(entry.snapshot);
    if (
      typeof entry.storeId !== 'string' ||
      entry.storeId === '' ||
      typeof entry.productId !== 'string' ||
      entry.productId === '' ||
      typeof entry.variantId !== 'string' ||
      entry.variantId === '' ||
      quantity === null ||
      (quantityToMilli(quantity) ?? 0n) <= 0n ||
      snapshot === null
    ) {
      continue;
    }
    const line: GuestCartLine = {
      storeId: entry.storeId,
      productId: entry.productId,
      variantId: entry.variantId,
      quantity,
      addedAt: typeof entry.addedAt === 'string' ? entry.addedAt : new Date(0).toISOString(),
      snapshot,
    };
    const id = guestLineId(line);
    if (seen.has(id)) continue;
    seen.add(id);
    lines.push(line);
    if (lines.length >= MAX_GUEST_LINES) break;
  }
  return lines;
}

export function serializeGuestCart(lines: readonly GuestCartLine[]): string {
  return JSON.stringify(lines);
}

/** Largest quantity the snapshot rules allow, or null when uncapped. */
function quantityCap(snapshot: GuestCartSnapshot): bigint | null {
  const available = quantityToMilli(snapshot.availableUnits);
  const max = snapshot.maxOrderQty === null ? null : quantityToMilli(snapshot.maxOrderQty);
  if (available === null) return max;
  if (max === null) return available;
  return available < max ? available : max;
}

export type GuestAddResult =
  { ok: true; lines: GuestCartLine[] } | { ok: false; reason: 'invalid' | 'stock' | 'limit' };

/**
 * Adds (or increments) a guest line. The merged quantity must stay
 * inside the snapshot's stock/max cap — the same refusal the server
 * would give a signed-in add — so the guest is told now, not at
 * checkout after login.
 */
export function addGuestLine(
  lines: readonly GuestCartLine[],
  input: Omit<GuestCartLine, 'addedAt'> & { addedAt?: string },
): GuestAddResult {
  const addMilli = quantityToMilli(input.quantity);
  if (addMilli === null || addMilli <= 0n) return { ok: false, reason: 'invalid' };
  const existing = lines.find(
    (line) => line.storeId === input.storeId && line.variantId === input.variantId,
  );
  const mergedMilli =
    (existing === undefined ? 0n : (quantityToMilli(existing.quantity) ?? 0n)) + addMilli;
  const cap = quantityCap(input.snapshot);
  if (cap !== null && mergedMilli > cap) return { ok: false, reason: 'stock' };
  if (existing === undefined) {
    if (lines.length >= MAX_GUEST_LINES) return { ok: false, reason: 'limit' };
    return {
      ok: true,
      lines: [...lines, { ...input, addedAt: input.addedAt ?? new Date().toISOString() }],
    };
  }
  return {
    ok: true,
    lines: lines.map((line) =>
      line === existing
        ? {
            ...line,
            quantity: milliToQuantity(mergedMilli),
            // Fresh price/stock, but the first-add price stands so
            // a moved price still surfaces (server-cart rule).
            snapshot: { ...input.snapshot, priceAtAdd: line.snapshot.priceAtAdd },
          }
        : line,
    ),
  };
}

/**
 * Sets a guest line's quantity (`0` removes). Returns null when the
 * target breaks the snapshot rules (below minimum, off-step, above
 * stock/max) — the steppers only offer valid targets, so null means
 * stale rules and the caller re-hydrates instead of guessing.
 */
export function setGuestLineQuantity(
  lines: readonly GuestCartLine[],
  itemId: string,
  quantity: string,
): GuestCartLine[] | null {
  const target = quantityToMilli(quantity);
  if (target === null) return null;
  const line = lines.find((candidate) => guestLineId(candidate) === itemId);
  if (line === undefined) return null;
  if (target === 0n) return lines.filter((candidate) => candidate !== line);
  const min = quantityToMilli(line.snapshot.minOrderQty);
  const step = quantityToMilli(line.snapshot.qtyStep);
  if (min === null || step === null || step <= 0n) return null;
  if (target < min || target % step !== 0n) return null;
  const cap = quantityCap(line.snapshot);
  if (cap !== null && target > cap) return null;
  return lines.map((candidate) =>
    candidate === line ? { ...candidate, quantity: milliToQuantity(target) } : candidate,
  );
}

export function removeGuestLine(lines: readonly GuestCartLine[], itemId: string): GuestCartLine[] {
  return lines.filter((line) => guestLineId(line) !== itemId);
}

export function clearGuestStore(lines: readonly GuestCartLine[], storeId: string): GuestCartLine[] {
  return lines.filter((line) => line.storeId !== storeId);
}

/**
 * Refreshes every line of one product from the public product read:
 * live price/stock/rules/store replace the snapshot, while
 * `priceAtAdd` stands so a moved price surfaces exactly like a
 * server cart's `priceChanged`. A variant that vanished from the
 * catalog reads as unavailable (stock `0`), never silently dropped.
 */
export function hydrateGuestLines(
  lines: readonly GuestCartLine[],
  product: PublicProductDetail,
): GuestCartLine[] {
  return lines.map((line) => {
    if (line.productId !== product.id) return line;
    const variant = product.variants.find((candidate) => candidate.id === line.variantId);
    if (variant === undefined) {
      return { ...line, snapshot: { ...line.snapshot, availableUnits: '0' } };
    }
    return {
      ...line,
      storeId: product.storeId,
      snapshot: {
        ...line.snapshot,
        productNameEn: product.nameEn,
        productNameNe: product.nameNe,
        variantNameEn: variant.nameEn,
        variantNameNe: variant.nameNe,
        storeNameEn: product.store.nameEn,
        storeNameNe: product.store.nameNe,
        storeSlug: product.store.slug,
        storeOpenNow: product.store.openNow,
        unit: variant.unit,
        unitPrice: variant.price,
        regularPrice: variant.regularPrice,
        mrp: variant.mrp,
        imageUrl: product.imageUrl,
        minOrderQty: variant.minOrderQty,
        qtyStep: variant.qtyStep,
        maxOrderQty: variant.maxOrderQty,
        availableUnits: variant.availableUnits,
        allowFractional: variant.allowFractional,
      },
    };
  });
}

/** Half-up paisa line total, the server's `line_total` arithmetic. */
function lineTotalPaisa(line: GuestCartLine): bigint {
  const paisa = moneyToPaisa(line.snapshot.unitPrice) ?? 0n;
  const milli = quantityToMilli(line.quantity) ?? 0n;
  return (paisa * milli + 500n) / 1000n;
}

function toCartLine(line: GuestCartLine): CartLine {
  const snapshot = line.snapshot;
  const available = quantityToMilli(snapshot.availableUnits) ?? 0n;
  const quantity = quantityToMilli(line.quantity) ?? 0n;
  return {
    id: guestLineId(line),
    variantId: line.variantId,
    productId: line.productId,
    productNameEn: snapshot.productNameEn,
    productNameNe: snapshot.productNameNe,
    variantNameEn: snapshot.variantNameEn,
    variantNameNe: snapshot.variantNameNe,
    unit: snapshot.unit,
    imageUrl: snapshot.imageUrl,
    quantity: line.quantity,
    unitPriceAtAdd: snapshot.priceAtAdd,
    currentUnitPrice: snapshot.unitPrice,
    regularUnitPrice: snapshot.regularPrice,
    flashDeal: null,
    currentMrp: snapshot.mrp,
    priceChanged: snapshot.priceAtAdd !== snapshot.unitPrice,
    lineTotal: paisaToMoney(lineTotalPaisa(line)),
    availableUnits: snapshot.availableUnits,
    inStock: available > 0n,
    stockSufficient: available >= quantity,
    allowFractional: snapshot.allowFractional,
    minOrderQty: snapshot.minOrderQty,
    qtyStep: snapshot.qtyStep,
    maxOrderQty: snapshot.maxOrderQty,
    addedAt: line.addedAt,
  };
}

/**
 * Guest lines as per-store carts in the server list's shape, most
 * recently touched store first (the API list order), lines in the
 * order they were first added.
 */
export function guestCarts(lines: readonly GuestCartLine[]): CartListItem[] {
  const byStore = new Map<string, GuestCartLine[]>();
  for (const line of lines) {
    const group = byStore.get(line.storeId);
    if (group === undefined) byStore.set(line.storeId, [line]);
    else group.push(line);
  }
  const carts = [...byStore.entries()].map(([storeId, group]) => {
    const items = group.map(toCartLine);
    const subtotal = group.reduce((sum, line) => sum + lineTotalPaisa(line), 0n);
    const first = group[0] as GuestCartLine;
    const addedAts = group.map((line) => line.addedAt).sort();
    const cart: CartListItem = {
      cart: {
        id: `guest:${storeId}`,
        storeId,
        status: 'active',
        createdAt: addedAts[0] as string,
        updatedAt: addedAts[addedAts.length - 1] as string,
      },
      storeId,
      store: {
        id: storeId,
        slug: first.snapshot.storeSlug ?? '',
        nameEn: first.snapshot.storeNameEn,
        nameNe: first.snapshot.storeNameNe,
        logoUrl: null,
        openNow: first.snapshot.storeOpenNow ?? true,
        status: 'approved',
      },
      items,
      itemCount: items.length,
      subtotal: paisaToMoney(subtotal),
    };
    return cart;
  });
  return carts.sort((a, b) => (b.cart?.updatedAt ?? '').localeCompare(a.cart?.updatedAt ?? ''));
}

/** Lines to replay into the server cart on login, oldest first. */
export function guestMergePlan(
  lines: readonly GuestCartLine[],
): Array<{ storeId: string; variantId: string; quantity: string }> {
  return [...lines]
    .sort((a, b) => a.addedAt.localeCompare(b.addedAt))
    .map((line) => ({
      storeId: line.storeId,
      variantId: line.variantId,
      quantity: line.quantity,
    }));
}

/** Snapshot from a catalog product + variant (store summary when known). */
export function guestSnapshotFromCatalog(
  product: ApiSchema<'CatalogProduct'>,
  variant: ApiSchema<'CatalogVariant'>,
  store?: {
    nameEn: string;
    nameNe: string;
    slug: string;
    openNow: boolean;
  } | null,
): GuestCartSnapshot {
  return {
    productNameEn: product.nameEn,
    productNameNe: product.nameNe,
    variantNameEn: variant.nameEn,
    variantNameNe: variant.nameNe,
    storeNameEn: store?.nameEn ?? '',
    storeNameNe: store?.nameNe ?? '',
    storeSlug: store?.slug ?? null,
    storeOpenNow: store?.openNow ?? null,
    unit: variant.unit,
    unitPrice: variant.price,
    priceAtAdd: variant.price,
    regularPrice: variant.regularPrice,
    mrp: variant.mrp,
    imageUrl: product.imageUrl,
    minOrderQty: variant.minOrderQty,
    qtyStep: variant.qtyStep,
    maxOrderQty: variant.maxOrderQty,
    availableUnits: variant.availableUnits,
    allowFractional: variant.allowFractional,
  };
}
