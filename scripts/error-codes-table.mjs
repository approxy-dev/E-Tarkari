#!/usr/bin/env node
/**
 * Regenerates the error-code table in `apps/api/README.md` (T7.10).
 *
 * The table is a rendering of three sources that already have to agree:
 * `ERROR_CODES` and `API_ERROR_STATUS` in
 * `packages/shared/src/constants/index.ts`, and the English strings in
 * `packages/shared/src/i18n/locales/en.json` (`errors.*`). It drifted
 * once already (the README listed the Phase 2 set of 46 while the code
 * carried 90), so it is generated between markers and `--check` fails
 * when the committed table is stale — the same contract as
 * `openapi:check` and `check:api-types`.
 *
 * Parsing is from source, like `packages/shared/scripts/check-i18n.mjs`,
 * so the script needs no build and no dependencies. If the declaration
 * shape changes, the parse fails loudly rather than emitting a partial
 * table.
 *
 * Run with: pnpm docs:error-codes        (rewrite the table)
 *           pnpm docs:error-codes:check  (fail if stale)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const constantsPath = path.join(root, 'packages/shared/src/constants/index.ts');
const localePath = path.join(root, 'packages/shared/src/i18n/locales/en.json');
const readmePath = path.join(root, 'apps/api/README.md');

export const START_MARKER = '<!-- error-codes:start -->';
export const END_MARKER = '<!-- error-codes:end -->';

/** Extracts the `ERROR_CODES` string literals, in declaration order. */
export function parseErrorCodes(source) {
  const declaration = /export const ERROR_CODES = \[([\s\S]*?)\] as const;/.exec(source);
  if (!declaration) {
    throw new Error(
      'error-codes-table: could not find `export const ERROR_CODES = [...] as const;` ' +
        'in packages/shared/src/constants/index.ts; update parseErrorCodes with it',
    );
  }
  const codes = [...declaration[1].matchAll(/'([A-Z][A-Z0-9_]*)'/g)].map((match) => match[1]);
  if (codes.length === 0) {
    throw new Error('error-codes-table: ERROR_CODES parsed as empty; refusing to emit');
  }
  const duplicates = codes.filter((code, index) => codes.indexOf(code) !== index);
  if (duplicates.length > 0) {
    throw new Error(
      `error-codes-table: duplicate error code(s): ${[...new Set(duplicates)].join(', ')}`,
    );
  }
  return codes;
}

/** Extracts the `API_ERROR_STATUS` code-to-status entries. */
export function parseErrorStatuses(source) {
  const declaration =
    /export const API_ERROR_STATUS: Record<ErrorCode, number> = \{([\s\S]*?)\n\};/.exec(source);
  if (!declaration) {
    throw new Error(
      'error-codes-table: could not find `export const API_ERROR_STATUS … = {…};` ' +
        'in packages/shared/src/constants/index.ts; update parseErrorStatuses with it',
    );
  }
  const statuses = new Map();
  for (const match of declaration[1].matchAll(/^\s+([A-Z][A-Z0-9_]*):\s+(\d+),/gm)) {
    statuses.set(match[1], Number(match[2]));
  }
  if (statuses.size === 0) {
    throw new Error('error-codes-table: API_ERROR_STATUS parsed as empty; refusing to emit');
  }
  return statuses;
}

/**
 * Renders the Markdown table. Throws listing every disagreement between
 * the three sources, so a code without a status or an English string
 * fails here with the same plainness as `shared:check-i18n`.
 */
export function renderErrorCodeTable(codes, statuses, english) {
  const problems = [];
  for (const code of codes) {
    if (!statuses.has(code)) problems.push(`${code}: no API_ERROR_STATUS entry`);
    if (typeof english[code] !== 'string' || english[code].trim() === '') {
      problems.push(`${code}: no English errors.${code} string`);
    }
  }
  for (const code of statuses.keys()) {
    if (!codes.includes(code)) problems.push(`${code}: API_ERROR_STATUS entry without a code`);
  }
  if (problems.length > 0) {
    throw new Error(`error-codes-table: sources disagree:\n  - ${problems.join('\n  - ')}`);
  }
  const escapeCell = (text) => text.replace(/\|/g, '\\|');
  const cells = [
    ['Code', 'HTTP', 'messageKey', 'English string'],
    ...codes.map((code) => [
      `\`${code}\``,
      String(statuses.get(code)),
      `\`errors.${code}\``,
      escapeCell(english[code]),
    ]),
  ];
  // Emit the column-padded form Prettier produces, so `format:check`
  // and `--check` agree on the same bytes instead of fighting.
  const widths = cells[0].map((_, column) =>
    Math.max(3, ...cells.map((row) => row[column].length)),
  );
  const renderRow = (row) =>
    `| ${row.map((cell, column) => cell.padEnd(widths[column])).join(' | ')} |`;
  return [
    renderRow(cells[0]),
    `| ${widths.map((width) => '-'.repeat(width)).join(' | ')} |`,
    ...cells.slice(1).map(renderRow),
  ].join('\n');
}

/** Splices the rendered table between the README markers. */
export function spliceTable(readme, table) {
  const start = readme.indexOf(START_MARKER);
  const end = readme.indexOf(END_MARKER);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(
      `error-codes-table: apps/api/README.md must contain ${START_MARKER} … ${END_MARKER} ` +
        'around the error-code table',
    );
  }
  return `${readme.slice(0, start + START_MARKER.length)}\n\n${table}\n\n${readme.slice(end)}`;
}

function main() {
  const checkOnly = process.argv.includes('--check');
  const source = readFileSync(constantsPath, 'utf8');
  const codes = parseErrorCodes(source);
  const table = renderErrorCodeTable(
    codes,
    parseErrorStatuses(source),
    JSON.parse(readFileSync(localePath, 'utf8')).errors ?? {},
  );
  const readme = readFileSync(readmePath, 'utf8');
  const next = spliceTable(readme, table);
  if (checkOnly) {
    if (next !== readme) {
      process.stderr.write(
        'error-codes-table: the README error-code table is stale. ' +
          'Run `pnpm docs:error-codes` and commit the result.\n',
      );
      process.exitCode = 1;
      return;
    }
    process.stdout.write(`error-codes-table ok: ${codes.length} codes, README table current.\n`);
    return;
  }
  if (next !== readme) writeFileSync(readmePath, next, 'utf8');
  process.stdout.write(
    `error-codes-table: wrote ${codes.length} codes to apps/api/README.md` +
      `${next === readme ? ' (already current)' : ''}.\n`,
  );
}

const invokedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    main();
  } catch (error) {
    process.stderr.write(
      `error-codes-table failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
