/**
 * Hardcoded-string gate for the mobile app (T10.10).
 *
 * ROADMAP §3 rule 6 / §12 T10.10: no user-visible string outside the shared
 * dictionaries (`packages/shared/src/i18n/locales/{en,ne}.json`). A string
 * typed straight into JSX renders in one language only — exactly the bug
 * bilingual-by-construction exists to prevent — so this gate fails the web
 * lint when it finds:
 *
 *   1. JSX text containing letters (`<p>Fresh vegetables</p>`),
 *   2. literal user-visible props (`placeholder="Search…"`,
 *      `accessibilityLabel=`, `accessibilityHint=`, `title=`, `label=`,
 *      `headerTitle=`),
 *   3. string literals rendered as JSX children (`{'Fresh vegetables'}`).
 *
 * Pragmatic, not a parser: punctuation/symbol-only text (`×`, `·`, `:`),
 * expressions (`{t('web.home.heroTitle')}`), and code comparisons are not
 * flagged. Genuine exceptions (a brand mark that is identical in both
 * languages, say) go in ALLOWLIST with a reason — an entry without a
 * reason is itself a failure, so the list cannot become a junk drawer.
 *
 * Run: `pnpm --filter @etarkari/mobile check:strings` (also part of `lint`).
 * Extra path arguments scan those files/dirs instead of `app/` + `src/`
 * (tests use
 * this to prove a planted string is caught).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** @type {Array<{ file: string, text: string, reason: string }>} */
export const ALLOWLIST = [];

const LETTER = /\p{L}/u;
// Captures that are really code (comparisons, generics) rather than JSX
// text: `a > b && c < d` yields " b && c ". JSX copy never contains these.
const CODE_LIKE = /&&|\|\||;|=>|\(|\)|\[|\]|\breturn\b|\bconst\b/;

function lineOf(source, index) {
  return source.slice(0, index).split('\n').length;
}

function isAllowlisted(filename, text) {
  return ALLOWLIST.some(
    (entry) => filename.endsWith(entry.file) && entry.text === text && entry.reason.trim() !== '',
  );
}

/**
 * Pure scan: TSX source + filename -> list of
 * `{ file, line, kind, text }` violations. Exported for tests.
 */
export function findHardcodedStrings(source, filename) {
  // Comments may quote example copy; they never render.
  const stripped = source
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '))
    .replace(/^\s*\/\/.*$/gm, (match) => ' '.repeat(match.length));

  const violations = [];
  const report = (index, kind, raw) => {
    const text = raw.trim().replace(/\s+/g, ' ');
    if (text === '' || !LETTER.test(text) || isAllowlisted(filename, text)) return;
    violations.push({ file: filename, line: lineOf(stripped, index), kind, text });
  };

  for (const match of stripped.matchAll(/>([^<>{}]+)</g)) {
    // `=> Promise<boolean>` is a type annotation, not JSX text: the `>`
    // belongs to the arrow. (Found by T8.02's session provider interface.)
    if (stripped[match.index - 1] === '=') continue;
    if (!CODE_LIKE.test(match[1])) report(match.index, 'jsx-text', match[1]);
  }
  for (const match of stripped.matchAll(
    /\b(placeholder|accessibilityLabel|accessibilityHint|aria-label|alt|title|label|headerTitle)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
  )) {
    report(match.index, `prop:${match[1]}`, match[2] ?? match[3] ?? '');
  }
  for (const match of stripped.matchAll(/>\s*\{\s*(['"`])((?:(?!\1)[^\\]|\\.)*)\1\s*\}\s*</g)) {
    report(match.index, 'jsx-string-literal', match[2]);
  }
  return violations.sort((a, b) => a.line - b.line);
}

function collectTsx(target, out) {
  const stat = statSync(target);
  if (stat.isDirectory()) {
    for (const entry of readdirSync(target).sort()) {
      if (entry === 'node_modules' || entry === '.expo') continue;
      collectTsx(path.join(target, entry), out);
    }
  } else if (/\.tsx$/.test(target) && !/\.test\.tsx$/.test(target)) {
    out.push(target);
  }
}

function main() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const targets = process.argv.slice(2);
  const roots =
    targets.length > 0
      ? targets
      : [path.resolve(here, '..', 'app'), path.resolve(here, '..', 'src')];
  const files = [];
  for (const root of roots) collectTsx(path.resolve(root), files);

  const violations = files.flatMap((file) =>
    findHardcodedStrings(readFileSync(file, 'utf8'), path.relative(process.cwd(), file)),
  );
  if (violations.length > 0) {
    console.error(
      `check-hardcoded-strings: ${violations.length} hardcoded user-visible string(s); ` +
        'move them into packages/shared dictionaries (en + ne) and render via t():',
    );
    for (const violation of violations) {
      console.error(`  ${violation.file}:${violation.line} [${violation.kind}] ${violation.text}`);
    }
    process.exit(1);
  }
  console.log(`check-hardcoded-strings: ok (${files.length} tsx files, no hardcoded strings)`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main();
}
