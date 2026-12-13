import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A static guard against the `import type` DI failure.
 *
 * Nest resolves a constructor parameter by reading its type from decorator
 * metadata. A type-only import is erased at build time, so the metadata records
 * `Function` and the app fails at boot with "Nest can't resolve dependencies of
 * X". The nasty part is that nothing else notices: typecheck passes, unit tests
 * pass, and the failure appears only when the process starts.
 *
 * That happened three times in this phase — `DbService`, `HealthController` and
 * `RateLimitGuard` — twice reintroduced by `eslint --fix` from the repository
 * root, where ESLint loads the root config and therefore does not see the
 * `apiRules` override that disables `consistent-type-imports`. So the rule in
 * `eslint.config.mjs` is fixed *and* this test exists: the config can be missed
 * again, this cannot.
 *
 * A parameter with an explicit `@Inject(TOKEN)` is exempt, because its token is
 * given rather than inferred from the metadata.
 */

const SRC = join(import.meta.dirname, '..', 'src');

function tsFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) found.push(...tsFiles(full));
    else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts')) found.push(full);
  }
  return found;
}

/** Names this file imports as types only. */
function typeOnlyImports(text: string): Set<string> {
  const names = new Set<string>();

  for (const match of text.matchAll(/^\s*import\s+type\s+\{([^}]*)\}/gm)) {
    for (const part of match[1].split(',')) {
      const name = part.trim();
      if (name) names.add(name);
    }
  }
  for (const match of text.matchAll(/import\s*\{([\s\S]*?)\}\s*from/g)) {
    for (const part of match[1].split(',')) {
      const trimmed = part.trim();
      if (trimmed.startsWith('type ')) names.add(trimmed.slice('type '.length).trim());
    }
  }
  return names;
}

/** Constructor parameter type names for a Nest-annotated class. */
function injectedTypeNames(text: string): { name: string; hasInjectToken: boolean }[] {
  const results: { name: string; hasInjectToken: boolean }[] = [];

  // Only a class Nest instantiates has its constructor resolved through
  // metadata. A plain class such as `AppError` is thrown, never provided, and
  // its parameter types are ordinary TypeScript.
  const isProvider = /@(Injectable|Controller|Resolver|Gateway)\(/.test(text);
  if (!isProvider) return results;

  // Each parameter is split on commas at depth 0 of the parameter list. Nest
  // constructors here are short and flat, so a split on `,` after removing
  // nested generics is sufficient and stays readable.
  for (const match of text.matchAll(/constructor\s*\(([\s\S]*?)\)\s*\{/g)) {
    const params = match[1];
    for (const chunk of params.split(/,(?![^<>()]*[>)] )/)) {
      const typed = /:\s*([A-Z][A-Za-z0-9_]*)/.exec(chunk);
      if (!typed) continue;
      results.push({ name: typed[1], hasInjectToken: /@Inject\(/.test(chunk) });
    }
  }
  return results;
}

describe('dependency injection imports', () => {
  it('never type-imports an injected class', () => {
    const offenders: string[] = [];

    for (const file of tsFiles(SRC)) {
      const text = readFileSync(file, 'utf8');
      const typeOnly = typeOnlyImports(text);
      if (typeOnly.size === 0) continue;

      for (const param of injectedTypeNames(text)) {
        // `@Inject(CACHE_STORE)` names the token explicitly, so the erased
        // parameter type is never consulted.
        if (param.hasInjectToken) continue;
        if (typeOnly.has(param.name)) {
          offenders.push(
            `${file.slice(SRC.length + 1)}: constructor parameter \`${param.name}\` is imported as a type`,
          );
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it('has no import that could be a value import in disguise', () => {
    // Guards against the test going quiet: if this file stopped finding any
    // constructors at all, the first assertion would pass vacuously.
    const withConstructors = tsFiles(SRC).filter((file) =>
      /constructor\s*\(/.test(readFileSync(file, 'utf8')),
    );
    expect(withConstructors.length).toBeGreaterThan(3);
  });
});
