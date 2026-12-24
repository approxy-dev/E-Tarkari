/**
 * Nepali copy QA audit (T11.08) — the automated half of the human
 * review gate. It cannot judge whether a sentence reads well; a
 * native speaker still has to do that (docs/nepali-review.md). What
 * it CAN do is prove the objective properties a reviewer should not
 * have to eyeball across 3,000+ strings:
 *
 *   FAIL (exit 1, `--check` and default):
 *   - key parity en <-> ne, empty/whitespace strings
 *   - placeholder sets identical per key
 *   - a Nepali string with no Devanagari that is not on the
 *     allowlist (brand names, format placeholders, pure
 *     interpolation lines) — i.e. an untranslated leftover
 *   - a Nepali string identical to its English twin, same allowlist
 *   - forbidden glossary variants (स्टोर for store, रू as the
 *     currency mark, `Rs.` with the full stop) — the canonical
 *     forms are पसल / रु / `Rs`, matching formatMoney and the
 *     wallet copy
 *
 *   WARN (reported, never fails): the judgement calls a reviewer
 *   confirms or overrules —
 *   - Latin-script words left inside Nepali strings (KYC, COD,
 *     JPEG … may be right; the list is for the reviewer)
 *   - ASCII digits inside Nepali strings (input-format examples
 *     like `9812345678` are deliberate; prose numbers should be
 *     Devanagari)
 *   - glossary variant counts (सहयोग vs सहायता, लगइन vs साइन इन)
 *   - length-ratio outliers (a much shorter Nepali string may be a
 *     truncated translation)
 *
 * Notification templates get one extra check: every template has a
 * title and a body in both languages (the API catalog pins the
 * param names; this pins the shape the renderer assumes).
 *
 * Run: pnpm shared:audit-i18n          (report + fail on defects)
 *      node scripts/audit-i18n.mjs --json
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const localePaths = {
  en: path.resolve(here, '..', 'src', 'i18n', 'locales', 'en.json'),
  ne: path.resolve(here, '..', 'src', 'i18n', 'locales', 'ne.json'),
};

const DEVANAGARI = /[\u0900-\u097F]/;

/**
 * Keys whose Nepali value legitimately carries no Devanagari (and
 * may equal the English): language names, brand/provider names,
 * input-format placeholders, and pure-interpolation lines whose
 * words arrive as params. Anything new must be added here with the
 * same justification, or translated.
 */
export const NO_DEVANAGARI_ALLOWLIST = new Set([
  '$meta.language',
  'web.meta.titleTemplate',
  'web.languageNames.en',
  'web.languageNames.ne',
  'web.account.profile.emailPlaceholder',
  'web.catalog.mrpLabel',
  'web.orders.refundLine',
  'web.orders.reorderSkippedLine',
  'web.orders.returnLine',
  'console.orders.paymentMethod.esewa',
  'console.orders.paymentMethod.khalti',
  'console.orders.detail.refundLine',
  'console.orders.detail.historyLine',
  'console.orders.weigh.equivalent',
  'console.admin.refunds.methodValue.esewa',
  'console.admin.refunds.methodValue.khalti',
  'console.admin.payouts.method.esewa',
  'console.admin.payouts.method.khalti',
  'console.platform.reports.payments.method.esewa',
  'console.platform.reports.payments.method.khalti',
  'mobile.riderLicenseExpiryPlaceholder',
  // Phase D Rider Admin: payment provider brand names, the KYC
  // acronym used across the console, and a bare em-dash placeholder.
  'console.riderAdmin.codMethod.esewa',
  'console.riderAdmin.codMethod.khalti',
  'console.riderAdmin.col.kyc',
  'console.riderAdmin.registrationStatus.none',
  // Exact-design console sheets: email-format placeholder, the MFA /
  // GMV acronyms used across the console, and keyboard-key labels.
  'console.auth.emailPlaceholder',
  'console.auth.mfaStep',
  'console.sheet.ctrlK',
  'console.sheet.gmv',
  'console.sheet.jkKeys',
]);

/**
 * Glossary variants that are simply wrong against the canonical
 * term the rest of the dictionary uses. `pattern` must not match
 * the canonical form's legitimate uses (रू is also the plural
 * suffix in पसलहरू, so the currency rule anchors on `रू {`).
 */
export const FORBIDDEN_VARIANTS = [
  {
    language: 'ne',
    pattern: /स्टोर/,
    rule: 'store is पसल everywhere else (229 strings); स्टोर is the odd one out',
  },
  {
    language: 'ne',
    pattern: /(^|\s)रू\s*\{/,
    rule: 'currency mark is रु (wallet copy); रू is the plural suffix, not the rupee',
  },
  {
    language: 'en',
    pattern: /\bRs\./,
    rule: 'currency mark is `Rs` with no full stop (formatMoney, wallet copy)',
  },
];

/** Variant groups counted for the reviewer; not defects by themselves. */
export const GLOSSARY_GROUPS = [
  { term: 'store', variants: ['पसल', 'स्टोर', 'दोकान'] },
  { term: 'order', variants: ['अर्डर', 'आदेश'] },
  { term: 'delivery', variants: ['डेलिभरी', 'वितरण'] },
  { term: 'rider', variants: ['राइडर'] },
  { term: 'wallet', variants: ['वालेट', 'वैलेट'] },
  { term: 'refund/return', variants: ['फिर्ता', 'रिफन्ड'] },
  { term: 'support/help', variants: ['सहयोग', 'सहायता', 'सपोर्ट'] },
  { term: 'customer', variants: ['ग्राहक', 'उपभोक्ता'] },
  { term: 'commission', variants: ['कमिसन', 'कमीशन'] },
  { term: 'cash on delivery', variants: ['डेलिभरीमा नगद', 'सामान पाएपछि नगद', 'COD'] },
  { term: 'log in / sign in', variants: ['लगइन', 'साइन इन', 'साइन-इन'] },
  { term: 'account', variants: ['खाता', 'अकाउन्ट'] },
  { term: 'payment', variants: ['भुक्तानी', 'पेमेन्ट'] },
  { term: 'offer/discount', variants: ['अफर', 'छुट'] },
];

/** Flattens a nested dictionary to dotted key -> string. */
export function flatten(dictionary, prefix = '') {
  const out = {};
  for (const [key, value] of Object.entries(dictionary)) {
    const pathKey = prefix === '' ? key : `${prefix}.${key}`;
    if (value !== null && typeof value === 'object') {
      Object.assign(out, flatten(value, pathKey));
    } else {
      out[pathKey] = value;
    }
  }
  return out;
}

function placeholders(value) {
  return [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}

/**
 * Pure audit: `{ en, ne }` nested dictionaries -> report object.
 * `defects` fail the gate; `warnings` are reviewer material.
 */
export function auditDictionaries(dictionaries) {
  const flat = { en: flatten(dictionaries.en), ne: flatten(dictionaries.ne) };
  const defects = [];
  const warnings = [];

  const enKeys = Object.keys(flat.en).sort();
  const neKeys = Object.keys(flat.ne).sort();
  for (const key of enKeys) {
    if (!(key in flat.ne)) defects.push(`parity: ${key} missing in ne`);
  }
  for (const key of neKeys) {
    if (!(key in flat.en)) defects.push(`parity: ${key} missing in en (orphan)`);
  }

  for (const language of ['en', 'ne']) {
    for (const [key, value] of Object.entries(flat[language])) {
      if (typeof value !== 'string' || value.trim() === '') {
        defects.push(`${language}: ${key} is empty or not a string`);
      } else if (value !== value.trim()) {
        defects.push(`${language}: ${key} has leading/trailing whitespace`);
      } else if (value.includes('  ')) {
        defects.push(`${language}: ${key} has a double space`);
      }
    }
  }

  for (const key of enKeys) {
    const en = flat.en[key];
    const ne = flat.ne[key];
    if (typeof en !== 'string' || typeof ne !== 'string') continue;
    if (JSON.stringify(placeholders(en)) !== JSON.stringify(placeholders(ne))) {
      defects.push(
        `placeholders: ${key} en {${placeholders(en).join(', ')}} != ne {${placeholders(ne).join(', ')}}`,
      );
    }
    if (!NO_DEVANAGARI_ALLOWLIST.has(key)) {
      if (!DEVANAGARI.test(ne)) {
        defects.push(`untranslated: ne ${key} has no Devanagari: ${JSON.stringify(ne)}`);
      } else if (ne === en) {
        defects.push(`untranslated: ne ${key} is identical to en`);
      }
    }
    // Length-ratio outliers: warn only — Nepali is often shorter,
    // but under 45% of a long English string smells truncated.
    if (en.length > 40 && ne.length / en.length < 0.45) {
      warnings.push(
        `short: ${key} ne is ${Math.round((ne.length / en.length) * 100)}% of en length`,
      );
    }
  }

  for (const { language, pattern, rule } of FORBIDDEN_VARIANTS) {
    for (const [key, value] of Object.entries(flat[language])) {
      if (typeof value === 'string' && pattern.test(value)) {
        defects.push(`glossary: ${language} ${key} matches ${pattern} — ${rule}`);
      }
    }
  }

  // Notification shape: title + body per template, both languages.
  for (const language of ['en', 'ne']) {
    const templates = dictionaries[language]?.notifications ?? {};
    for (const [template, parts] of Object.entries(templates)) {
      for (const part of ['title', 'body']) {
        if (typeof parts?.[part] !== 'string' || parts[part].trim() === '') {
          defects.push(`notifications: ${language} ${template}.${part} missing or empty`);
        }
      }
    }
  }

  // Reviewer material.
  const latinWords = new Map();
  const asciiDigitKeys = [];
  for (const [key, value] of Object.entries(flat.ne)) {
    if (typeof value !== 'string') continue;
    const withoutPlaceholders = value.replace(/\{\w+\}/g, '');
    for (const word of withoutPlaceholders.matchAll(/[A-Za-z][A-Za-z-]{2,}/g)) {
      latinWords.set(word[0], (latinWords.get(word[0]) ?? 0) + 1);
    }
    if (/[0-9]/.test(withoutPlaceholders)) asciiDigitKeys.push(key);
  }
  const glossary = GLOSSARY_GROUPS.map(({ term, variants }) => ({
    term,
    counts: Object.fromEntries(
      variants.map((variant) => [
        variant,
        Object.values(flat.ne).filter(
          (value) => typeof value === 'string' && value.includes(variant),
        ).length,
      ]),
    ),
  }));

  return {
    counts: {
      enKeys: enKeys.length,
      neKeys: neKeys.length,
      notificationTemplates: Object.keys(dictionaries.en?.notifications ?? {}).length,
      neWithDevanagari: Object.values(flat.ne).filter(
        (value) => typeof value === 'string' && DEVANAGARI.test(value),
      ).length,
      neAllowlistedNoDevanagari: [...NO_DEVANAGARI_ALLOWLIST].filter(
        (key) => typeof flat.ne[key] === 'string' && !DEVANAGARI.test(flat.ne[key]),
      ).length,
      neAsciiDigitStrings: asciiDigitKeys.length,
    },
    defects,
    warnings,
    latinWords: [...latinWords.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([word, count]) => ({ word, count })),
    asciiDigitKeys,
    glossary,
  };
}

function main() {
  const dictionaries = Object.fromEntries(
    Object.entries(localePaths).map(([language, localePath]) => [
      language,
      JSON.parse(readFileSync(localePath, 'utf8')),
    ]),
  );
  const report = auditDictionaries(dictionaries);
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    const c = report.counts;
    process.stdout.write(
      `i18n audit: ${c.enKeys} en keys, ${c.neKeys} ne keys, ` +
        `${c.notificationTemplates} notification templates, ` +
        `${c.neWithDevanagari} ne strings with Devanagari, ` +
        `${c.neAllowlistedNoDevanagari} allowlisted without, ` +
        `${c.neAsciiDigitStrings} ne strings with ASCII digits (reviewer list).\n`,
    );
    process.stdout.write(
      `glossary: ${report.glossary
        .map(
          ({ term, counts }) =>
            `${term} [${Object.entries(counts)
              .map(([variant, count]) => `${variant} ${count}`)
              .join(' / ')}]`,
        )
        .join('; ')}\n`,
    );
    process.stdout.write(
      `latin words in ne: ${report.latinWords.map(({ word, count }) => `${word}×${count}`).join(', ')}\n`,
    );
    for (const warning of report.warnings) {
      process.stdout.write(`  warn: ${warning}\n`);
    }
    if (report.defects.length > 0) {
      process.stderr.write(
        `i18n audit FAILED (${report.defects.length} defect(s)):\n` +
          report.defects.map((defect) => `  - ${defect}`).join('\n') +
          '\nFix the string, or allowlist it in scripts/audit-i18n.mjs with a reason. ' +
          'Subjective copy still needs the native-speaker review (docs/nepali-review.md).\n',
      );
      process.exitCode = 1;
      return;
    }
    process.stdout.write('i18n audit ok: no objective defects. Human review still required.\n');
  }
  if (report.defects.length > 0) process.exitCode = 1;
}

const invokedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    main();
  } catch (error) {
    process.stderr.write(
      `i18n audit failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
