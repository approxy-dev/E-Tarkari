/**
 * Writes `apps/api/openapi.json` from the Zod schemas.
 *
 * Deliberately does not construct the Nest application. `AppModule` builds
 * `DbService`, which requires `DATABASE_URL` and opens a pool; CI wants to diff
 * the generated document without a database, and the document does not depend on
 * one. The price is that this script cannot check the document against the
 * served routes — `test/openapi.test.ts` does that with a real application, and
 * it is the test that fails when a route is added without being documented.
 *
 * Run with: pnpm --filter @etarkari/api openapi:export
 * Add --check to verify the committed file is current instead of rewriting it
 * (the form CI uses: it fails on drift rather than silently regenerating).
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOpenApiDocument, type OpenApiDocument } from '../src/openapi/build.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const outputPath = path.resolve(here, '..', 'openapi.json');
const checkOnly = process.argv.includes('--check');

/** Stable formatting: two spaces, trailing newline, so a diff means a real change. */
function serialize(document: OpenApiDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

async function main(): Promise<void> {
  const document = buildOpenApiDocument();
  const next = serialize(document);

  if (checkOnly) {
    const { readFileSync, existsSync } = await import('node:fs');
    if (!existsSync(outputPath)) {
      process.stderr.write(`openapi.json is missing. Run without --check to create it.\n`);
      process.exitCode = 1;
      return;
    }
    const current = readFileSync(outputPath, 'utf8');
    if (current !== next) {
      process.stderr.write(
        'openapi.json is out of date. Run `pnpm --filter @etarkari/api openapi:export` and commit the result.\n',
      );
      process.exitCode = 1;
      return;
    }
    process.stdout.write('openapi.json is up to date.\n');
    return;
  }

  writeFileSync(outputPath, next, 'utf8');
  const paths = Object.keys(document.paths ?? {}).length;
  process.stdout.write(`Wrote ${path.relative(process.cwd(), outputPath)} (${paths} paths).\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(
    `openapi:export failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
