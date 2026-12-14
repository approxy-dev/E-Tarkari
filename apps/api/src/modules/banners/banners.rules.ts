/**
 * Banner rules (T7.03): the link-type vocabulary, the link/window
 * validation the schema and the service share, and the derived
 * admin `state`. Pure — no DB, no Nest — so the OpenAPI schema
 * (create-time pair checks), the service (merged PATCH checks) and
 * the unit tests all judge by the same code.
 *
 * Decisions where the roadmap was silent (phase7-notes §3):
 *
 *   - `link_type` is the 0001 CHECK verbatim, `product` included:
 *     `none | product | category | store | offer | url`.
 *   - A `url` link is https-only, host required, no embedded
 *     credentials, at most {@link MAX_BANNER_LINK_URL_LENGTH}
 *     characters, no whitespace/control characters anywhere (the
 *     URL parser silently strips tabs/newlines, so they are
 *     refused before parsing). That kills `javascript:`/`data:`/
 *     `http:` by construction. There is no host allowlist: banners
 *     are admin-authored marketing (partner campaigns live on
 *     partner domains) and no setting exists to hold one; the
 *     author is already trusted to publish to the home screen.
 *   - Entity links carry the target's UUID in `link_target`;
 *     existence is the service's in-transaction check, shape is
 *     judged here so a malformed id is a 422, never a cast error.
 *   - `none` carries no target: a target beside `none` is refused,
 *     not silently dropped, so the console learns its form is
 *     inconsistent instead of publishing a dead link.
 */

/** Every `banners.link_type` value. Mirrors the 0001 CHECK. */
export const BANNER_LINK_TYPES = ['none', 'product', 'category', 'store', 'offer', 'url'] as const;
export type BannerLinkType = (typeof BANNER_LINK_TYPES)[number];

/** Link types whose target is another row's id, existence-checked. */
export const BANNER_ENTITY_LINK_TYPES = ['product', 'category', 'store', 'offer'] as const;
export type BannerEntityLinkType = (typeof BANNER_ENTITY_LINK_TYPES)[number];

/**
 * The derived admin state, in precedence order: an inactive banner
 * is `inactive` whatever its window says (the switch is the
 * operator's intent); an active one is `expired` once `endsAt` has
 * passed, `scheduled` while `startsAt` is still ahead, else
 * `live` — exactly the public list's membership.
 */
export const BANNER_STATES = ['live', 'scheduled', 'expired', 'inactive'] as const;
export type BannerState = (typeof BANNER_STATES)[number];

/** Longest accepted `url` link target. */
export const MAX_BANNER_LINK_URL_LENGTH = 2048;

/** Sort orders are bounded so a typo cannot pin a banner forever. */
export const BANNER_SORT_ORDER_MIN = -100_000;
export const BANNER_SORT_ORDER_MAX = 100_000;

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One validation problem, in the error envelope's field/rule shape. */
export interface BannerFieldProblem {
  field: string;
  rule: string;
}

/**
 * Whether a `url` link target is publishable: https, a real host,
 * no credentials, bounded, and free of whitespace/control
 * characters (checked before parsing — `new URL` strips some).
 */
export function isHttpsBannerUrl(value: string): boolean {
  if (value.length === 0 || value.length > MAX_BANNER_LINK_URL_LENGTH) return false;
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

/**
 * Judges one (linkType, linkTarget) pair as a whole. Null means
 * the pair is coherent; existence of an entity target is separate
 * (the service, inside the writing transaction).
 */
export function linkTargetProblem(
  linkType: BannerLinkType,
  linkTarget: string | null,
): BannerFieldProblem | null {
  if (linkType === 'none') {
    return linkTarget === null ? null : { field: 'linkTarget', rule: 'link_target_not_allowed' };
  }
  if (linkTarget === null || linkTarget.length === 0) {
    return { field: 'linkTarget', rule: 'link_target_required' };
  }
  if (linkType === 'url') {
    return isHttpsBannerUrl(linkTarget) ? null : { field: 'linkTarget', rule: 'link_url_invalid' };
  }
  return UUID_SHAPE.test(linkTarget) ? null : { field: 'linkTarget', rule: 'link_target_invalid' };
}

/**
 * Judges a window: either bound may be open (null), but a closed
 * window must end after it starts — `chk_banner_dates`, judged
 * here first so the answer names the field. Equal bounds are an
 * empty window and refused, matching the CHECK's strict `>`.
 */
export function windowProblem(
  startsAt: Date | null,
  endsAt: Date | null,
): BannerFieldProblem | null {
  if (startsAt !== null && endsAt !== null && endsAt.getTime() <= startsAt.getTime()) {
    return { field: 'endsAt', rule: 'banner_window_invalid' };
  }
  return null;
}

/** The derived admin state at `now` (see {@link BANNER_STATES}). */
export function bannerState(
  banner: { isActive: boolean; startsAt: Date | null; endsAt: Date | null },
  now: Date,
): BannerState {
  if (!banner.isActive) return 'inactive';
  if (banner.endsAt !== null && banner.endsAt.getTime() <= now.getTime()) return 'expired';
  if (banner.startsAt !== null && banner.startsAt.getTime() > now.getTime()) return 'scheduled';
  return 'live';
}
