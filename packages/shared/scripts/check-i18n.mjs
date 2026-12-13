/**
 * Fails if any error code lacks an English or Nepali string (T2.19).
 *
 * The API returns `messageKey: "errors.<CODE>"` and never user-visible text
 * (spec §0 rule 11), so a code without a dictionary entry renders as a raw
 * uppercase token in the customer's UI — in exactly the failure moment the
 * message matters. The unit tests already assert this from inside the suite;
 * this script is the standalone gate (`pnpm shared:check-i18n`, run in CI)
 * that does not need a test runner, a build, or a database.
 *
 * It reads the three sources directly:
 *   - `src/constants/index.ts` — the `ERROR_CODES` list, parsed from source
 *     so the check works before `dist` exists. If the declaration's shape
 *     changes, the parse fails loudly rather than checking an empty list.
 *   - `src/i18n/locales/{en,ne}.json` — the `errors.*` dictionaries.
 *
 * Checked, per code: present in both languages and non-empty after trimming.
 * Also checked: no `errors.*` key without a matching code — an orphan hides
 * a rename, and the constants test already forbids it, so this adds no new
 * constraint, it just fails earlier and with a plainer message.
 *
 * Run with: pnpm shared:check-i18n
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const constantsPath = path.resolve(here, '..', 'src', 'constants', 'index.ts');
const localePaths = {
  en: path.resolve(here, '..', 'src', 'i18n', 'locales', 'en.json'),
  ne: path.resolve(here, '..', 'src', 'i18n', 'locales', 'ne.json'),
};

/**
 * Extracts the `ERROR_CODES` string literals from the constants source.
 * Exported for tests, which assert it agrees with the imported constant.
 */
export function parseErrorCodes(source) {
  const declaration = /export const ERROR_CODES = \[([\s\S]*?)\] as const;/.exec(source);
  if (!declaration) {
    throw new Error(
      'check-i18n: could not find `export const ERROR_CODES = [...] as const;` ' +
        'in packages/shared/src/constants/index.ts; update parseErrorCodes with it',
    );
  }
  const codes = [...declaration[1].matchAll(/'([A-Z][A-Z0-9_]*)'/g)].map((match) => match[1]);
  if (codes.length === 0) {
    throw new Error('check-i18n: ERROR_CODES parsed as empty; refusing to pass vacuously');
  }
  const duplicates = codes.filter((code, index) => codes.indexOf(code) !== index);
  if (duplicates.length > 0) {
    throw new Error(`check-i18n: duplicate error code(s): ${[...new Set(duplicates)].join(', ')}`);
  }
  return codes;
}

/**
 * Pure check: error codes + `{ en: {...}, ne: {...} }` error dictionaries ->
 * list of human-readable problems (empty when the contract holds).
 * Exported for tests.
 */
export function findErrorDictionaryProblems(codes, dictionaries) {
  const problems = [];
  const known = new Set(codes);
  for (const [language, dictionary] of Object.entries(dictionaries)) {
    if (dictionary === null || typeof dictionary !== 'object') {
      problems.push(`${language}: errors dictionary is missing or not an object`);
      continue;
    }
    for (const code of codes) {
      const value = dictionary[code];
      if (typeof value !== 'string' || value.trim() === '') {
        problems.push(`${language}: errors.${code} is missing or empty`);
      }
    }
    for (const key of Object.keys(dictionary).sort()) {
      if (!known.has(key)) {
        problems.push(`${language}: errors.${key} has no matching error code (orphan)`);
      }
    }
  }
  return problems;
}

function main() {
  const codes = parseErrorCodes(readFileSync(constantsPath, 'utf8'));
  const dictionaries = Object.fromEntries(
    Object.entries(localePaths).map(([language, localePath]) => [
      language,
      JSON.parse(readFileSync(localePath, 'utf8')).errors,
    ]),
  );
  const problems = findErrorDictionaryProblems(codes, dictionaries);
  if (problems.length > 0) {
    process.stderr.write(
      `shared:check-i18n failed (${problems.length} problem(s)):\n` +
        problems.map((problem) => `  - ${problem}`).join('\n') +
        '\nAdd the missing string(s) to packages/shared/src/i18n/locales/{en,ne}.json. ' +
        'Nepali strings need human review before release.\n',
    );
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `shared:check-i18n ok: ${codes.length} error codes, each with en + ne strings.\n`,
  );
}

const invokedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    main();
  } catch (error) {
    process.stderr.write(
      `shared:check-i18n failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
