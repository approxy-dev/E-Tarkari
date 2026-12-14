import type { ErrorCode } from '../constants';
import { toDevanagariDigits } from './digits';
import en from './locales/en.json';
import ne from './locales/ne.json';
import { DEFAULT_LANGUAGE, type Language } from './language';

/** Dictionaries, keyed by language. `en` is the schema; `ne` must match it exactly. */
export const dictionaries = { en, ne } as const;

export type Dictionary = typeof en;

/** One language's error strings: exactly one per error code, no orphans. */
export type ErrorMessages = Record<ErrorCode, string>;

/**
 * The error dictionaries, typed as a complete map over `ErrorCode`.
 *
 * The API returns `messageKey: "errors.<CODE>"` and never text; clients
 * render from these. The `Record<ErrorCode, string>` annotation is the
 * compile-time half of the contract — adding a code to `ERROR_CODES`
 * without both strings fails typecheck here, before `pnpm shared:check-i18n`
 * (the runtime/CI half, T2.19) even runs. The assignment proves every code
 * is present in both languages; the check script additionally proves there
 * are no orphan keys and no empty strings, which the type cannot see.
 */
export const errorMessages: Record<Language, ErrorMessages> = {
  en: en.errors,
  ne: ne.errors,
};

/** Union of every dotted key path in the dictionary, e.g. `'errors.OUT_OF_STOCK'`. */
type Leaves<T, Prefix extends string = ''> = {
  [K in keyof T & string]: T[K] extends string
    ? Prefix extends ''
      ? K
      : `${Prefix}.${K}`
    : Leaves<T[K], Prefix extends '' ? K : `${Prefix}.${K}`>;
}[keyof T & string];

export type MessageKey = Leaves<Dictionary>;

export type MessageParams = Record<string, string | number>;

function getPath(source: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, part) => {
    if (acc && typeof acc === 'object' && part in (acc as Record<string, unknown>)) {
      return (acc as Record<string, unknown>)[part];
    }
    return undefined;
  }, source);
}

/** Replaces `{name}` placeholders. Missing params are left visible so QA catches them. */
export function interpolate(template: string, params?: MessageParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in params ? String(params[key]) : match,
  );
}

/**
 * Looks up a message. Unknown keys return the key itself (visible in QA,
 * never a crash, never an empty screen).
 */
export function t(
  key: MessageKey | (string & {}),
  language: Language = DEFAULT_LANGUAGE,
  params?: MessageParams,
): string {
  const dict = dictionaries[language] ?? dictionaries[DEFAULT_LANGUAGE];
  const value = getPath(dict, key) ?? getPath(dictionaries[DEFAULT_LANGUAGE], key);
  if (typeof value !== 'string') return key;
  return interpolate(value, params);
}

/** Convenience: bind a language once. */
export function createTranslator(language: Language) {
  return (key: MessageKey | (string & {}), params?: MessageParams): string =>
    t(key, language, params);
}

/**
 * Renders an API error code in the caller's language — the client half of
 * the `messageKey: "errors.<CODE>"` contract. `params` is the error body's
 * interpolation values; the structured `fields` entry of a validation
 * failure is not a string/number and is ignored here (field-level rendering
 * reads `params.fields` directly).
 */
export function translateError(
  code: ErrorCode,
  language: Language = DEFAULT_LANGUAGE,
  params?: Record<string, unknown>,
): string {
  const interpolatable: MessageParams = {};
  for (const [key, value] of Object.entries(params ?? {})) {
    if (typeof value === 'string' || typeof value === 'number') {
      interpolatable[key] = value;
    }
  }
  return interpolate(errorMessages[language][code], interpolatable);
}

/** True when a notification `template_key` resolves in the given language. */
export function hasNotificationTemplate(templateKey: string): boolean {
  return (
    typeof getPath(dictionaries.en.notifications, templateKey) === 'object' &&
    typeof getPath(dictionaries.ne.notifications, templateKey) === 'object'
  );
}

/**
 * Params that are numbers the recipient reads, not identifiers they
 * type or names they recognise. In Nepali they render with
 * Devanagari digits, like every other number in the clients
 * (T11.08 audit: notification bodies were the one surface still
 * showing ASCII digits inside Nepali sentences). Names
 * (`storeName`, `riderName`, `productName`, `offerTitle`,
 * `category`) are never rewritten.
 */
const NUMERIC_NOTIFICATION_PARAMS = new Set(['amount', 'orderNumber', 'distance', 'quantity']);

/**
 * Re-renders a notification from `template_key + params` (DB stores those so the
 * list re-renders when the user switches language — Table_05 design).
 * Stored params stay ASCII; digit localisation is display-only, here.
 */
export function renderNotification(
  templateKey: string,
  params: MessageParams,
  language: Language,
): { title: string; body: string } {
  const displayParams: MessageParams =
    language === 'ne'
      ? Object.fromEntries(
          Object.entries(params).map(([key, value]) => [
            key,
            NUMERIC_NOTIFICATION_PARAMS.has(key)
              ? // The dispatch distance arrives as `500 m` / `1.2 km`;
                // its unit localises with its digits (किमि is the
                // store-distance copy's spelling).
                key === 'distance'
                ? toDevanagariDigits(String(value)).replace(/\bkm$/, 'किमि').replace(/\bm$/, 'मिटर')
                : toDevanagariDigits(String(value))
              : value,
          ]),
        )
      : params;
  const title = t(`notifications.${templateKey}.title`, language, displayParams);
  const body = t(`notifications.${templateKey}.body`, language, displayParams);
  return { title, body };
}

export { en, ne };
export * from './language';
export * from './digits';
