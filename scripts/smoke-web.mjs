#!/usr/bin/env node
/**
 * Scripted HTTP smoke for the customer web store (T8.08).
 *
 * Playwright decision (phase8-notes §8): no browser-automation tooling
 * is installed and this task adds no dependencies, so the repeatable
 * smoke is plain Node (>= 20, global fetch) against an already-running
 * web server (`pnpm --filter @etarkari/web build && … start`), plus the
 * manual checklist in phase8-notes §8 for what HTTP cannot prove
 * (drawer trap, carousel keys, viewport layout).
 *
 *   pnpm smoke:web
 *   SMOKE_WEB_BASE_URL=https://staging.example.com pnpm smoke:web
 *   SMOKE_STORE_SLUG=fresh-tarkari-dhangadhi pnpm smoke:web
 *
 * Checks: locale redirect, home/stores/help/legal in both locales with
 * canonical + hreflang + OG/Twitter metadata and the skip link,
 * private routes carrying noindex, robots.txt disallowing the private
 * surfaces, sitemap.xml covering static routes in both locales (and
 * never a private route), the first store/product found in the
 * sitemap/store page carrying dynamic metadata (SKIP when the API is
 * down and the sitemap is static-only), unknown-locale/route 404s, and
 * the brand OG asset + manifest. Response bodies are shape-checked,
 * never printed. Exit code 0 only when nothing failed.
 */

const baseUrl = (process.env.SMOKE_WEB_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const timeoutMs = Number(process.env.SMOKE_TIMEOUT_MS ?? 15_000);

const results = [];
/** Store slug discovered from the sitemap (or SMOKE_STORE_SLUG). */
let storeSlug = process.env.SMOKE_STORE_SLUG ?? null;
/** Product path discovered on the store page, when one is linked. */
let productPath = null;

function record(status, name, detail = '') {
  results.push({ status, name, detail });
  const label = status === 'pass' ? 'PASS' : status === 'fail' ? 'FAIL' : 'SKIP';
  process.stdout.write(`${label}  ${name}${detail ? ` — ${detail}` : ''}\n`);
}

async function request(path, { redirect = 'follow' } = {}) {
  const started = performance.now();
  const response = await fetch(`${baseUrl}${path}`, {
    redirect,
    signal: AbortSignal.timeout(timeoutMs),
    headers: { accept: 'text/html,application/xhtml+xml,application/xml,text/plain,*/*' },
  });
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    text,
    ms: Math.round(performance.now() - started),
  };
}

async function check(name, run) {
  try {
    const detail = await run();
    record('pass', name, detail ?? '');
  } catch (error) {
    record('fail', name, error instanceof Error ? error.message : String(error));
  }
}

function skip(name, reason) {
  record('skip', name, reason);
}

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

function expectStatus(actual, expected, what) {
  expect(actual === expected, `${what}: expected HTTP ${expected}, got ${actual}`);
}

function expectIncludes(html, needle, what) {
  expect(html.includes(needle), `${what}: missing ${needle}`);
}

/** Canonical + hreflang + OG assertions shared by every public page. */
function expectSeoHead(html, locale, route, what) {
  expectIncludes(html, `rel="canonical"`, what);
  expectIncludes(html, `/${locale}${route === '/' ? '' : route}"`, `${what} canonical`);
  expectIncludes(html, 'hrefLang="en"', `${what} hreflang en`);
  expectIncludes(html, 'hrefLang="ne"', `${what} hreflang ne`);
  expectIncludes(html, 'hrefLang="x-default"', `${what} hreflang x-default`);
  expectIncludes(html, 'property="og:title"', `${what} og:title`);
  expectIncludes(html, 'property="og:image"', `${what} og:image`);
  expectIncludes(html, 'name="twitter:card"', `${what} twitter card`);
  expectIncludes(html, '<title>', `${what} title`);
}

async function main() {
  await check('root redirects to a locale', async () => {
    const { status, headers } = await request('/', { redirect: 'manual' });
    expectStatus(status, 307, 'GET /');
    const location = headers.get('location') ?? '';
    expect(/\/(en|ne)$/.test(location), `GET /: unexpected Location ${location}`);
    return `307 → ${location}`;
  });

  for (const locale of ['en', 'ne']) {
    await check(`home /${locale} metadata + skip link`, async () => {
      const { status, text, ms } = await request(`/${locale}`);
      expectStatus(status, 200, `GET /${locale}`);
      expectIncludes(text, `<html lang="${locale}"`, 'html lang');
      expectSeoHead(text, locale, '/', 'home');
      expectIncludes(text, '/brand/og-image.png', 'brand OG image');
      expectIncludes(text, 'href="#main"', 'skip link');
      expectIncludes(text, 'id="main"', 'main landmark');
      return `${ms}ms`;
    });

    await check(`stores /${locale}/stores metadata`, async () => {
      const { status, text, ms } = await request(`/${locale}/stores`);
      expectStatus(status, 200, `GET /${locale}/stores`);
      expectSeoHead(text, locale, '/stores', 'stores');
      return `${ms}ms`;
    });

    await check(`help /${locale}/help renders (footer link target)`, async () => {
      const { status, text } = await request(`/${locale}/help`);
      expectStatus(status, 200, `GET /${locale}/help`);
      expectSeoHead(text, locale, '/help', 'help');
      expectIncludes(text, '<h1', 'help h1');
    });

    // T11.08 legal pages: bilingual, indexable, footer-linked, and
    // carrying the draft-status metadata until sign-off.
    for (const route of ['/terms', '/privacy', '/refund']) {
      await check(`legal /${locale}${route} renders`, async () => {
        const { status, text } = await request(`/${locale}${route}`);
        expectStatus(status, 200, `GET /${locale}${route}`);
        expectSeoHead(text, locale, route, 'legal');
        expectIncludes(text, '<h1', 'legal h1');
        expectIncludes(text, 'etarkari:legal-status', 'legal draft-status metadata');
        expect(!text.includes('web.legal.'), 'legal page must not render raw dictionary keys');
      });
    }
  }

  for (const route of ['/en/cart', '/en/login', '/en/account', '/ne/checkout', '/ne/orders']) {
    await check(`private ${route} is noindex`, async () => {
      const { status, text } = await request(route);
      expectStatus(status, 200, `GET ${route}`);
      expectIncludes(text, 'name="robots"', 'robots meta');
      expectIncludes(text, 'noindex', 'noindex');
    });
  }

  await check('robots.txt disallows private surfaces, advertises sitemap', async () => {
    const { status, text } = await request('/robots.txt');
    expectStatus(status, 200, 'GET /robots.txt');
    for (const disallow of [
      'Disallow: /en/account',
      'Disallow: /en/checkout',
      'Disallow: /en/cart',
      'Disallow: /en/orders',
      'Disallow: /en/login',
      'Disallow: /ne/account',
      'Disallow: /ne/checkout',
      'Disallow: /api/',
    ]) {
      expectIncludes(text, disallow, 'robots.txt');
    }
    expectIncludes(text, 'Sitemap:', 'robots.txt sitemap line');
    expectIncludes(text, '/sitemap.xml', 'robots.txt sitemap URL');
    expect(!text.includes('Disallow: /en/stores'), 'robots.txt must not disallow stores');
  });

  await check('sitemap.xml covers static routes, no private routes', async () => {
    const { status, text } = await request('/sitemap.xml');
    expectStatus(status, 200, 'GET /sitemap.xml');
    expectIncludes(text, '<urlset', 'sitemap urlset');
    for (const path of [
      '/en</loc>',
      '/ne</loc>',
      '/en/stores</loc>',
      '/ne/help</loc>',
      '/en/terms</loc>',
      '/ne/privacy</loc>',
      '/en/refund</loc>',
    ]) {
      expectIncludes(text, path, 'sitemap static route');
    }
    expectIncludes(text, 'hreflang="ne"', 'sitemap hreflang alternates');
    for (const priv of ['/account', '/checkout', '/cart', '/orders', '/login']) {
      expect(!text.includes(`${priv}</loc>`), `sitemap must not list ${priv}`);
    }
    if (storeSlug !== null) {
      expectIncludes(text, `/en/stores/${storeSlug}</loc>`, 'sitemap store entry');
      expectIncludes(text, `/ne/stores/${storeSlug}</loc>`, 'sitemap store entry ne');
    } else {
      const match = text.match(/\/en\/stores\/([a-z0-9][a-z0-9-]*)/);
      if (match) storeSlug = match[1];
    }
    return storeSlug === null ? 'static only (API down?)' : `store: ${storeSlug}`;
  });

  if (storeSlug === null) {
    skip('store page dynamic metadata', 'no store in sitemap (API down or empty catalogue)');
    skip('product page dynamic metadata', 'no store to discover a product from');
  } else {
    for (const locale of ['en', 'ne']) {
      await check(`store /${locale}/stores/${storeSlug} metadata`, async () => {
        const { status, text, ms } = await request(`/${locale}/stores/${storeSlug}`);
        expectStatus(status, 200, `GET /${locale}/stores/${storeSlug}`);
        expectSeoHead(text, locale, `/stores/${storeSlug}`, 'store');
        if (locale === 'en' && productPath === null) {
          const match = text.match(
            new RegExp(`href="(/en/stores/${storeSlug}/products/[0-9a-f-]{36})"`),
          );
          if (match) productPath = match[1];
        }
        return `${ms}ms`;
      });
    }
    if (productPath === null) {
      skip('product page dynamic metadata', 'no product linked from the store page');
    } else {
      await check(`product ${productPath} metadata`, async () => {
        const { status, text, ms } = await request(productPath);
        expectStatus(status, 200, `GET ${productPath}`);
        expectSeoHead(text, 'en', productPath.replace('/en', ''), 'product');
        return `${ms}ms`;
      });
      await check('product Nepali alternate resolves', async () => {
        const nePath = productPath.replace('/en/', '/ne/');
        const { status, text } = await request(nePath);
        expectStatus(status, 200, `GET ${nePath}`);
        expectSeoHead(text, 'ne', nePath.replace('/ne', ''), 'product ne');
      });
    }
  }

  await check('unknown locale and route are 404', async () => {
    expectStatus((await request('/fr')).status, 404, 'GET /fr');
    expectStatus((await request('/en/does-not-exist')).status, 404, 'GET /en/does-not-exist');
  });

  await check('brand OG asset and manifest serve', async () => {
    const og = await request('/brand/og-image.png');
    expectStatus(og.status, 200, 'GET /brand/og-image.png');
    expect((og.headers.get('content-type') ?? '').includes('image/png'), 'og-image content type');
    const manifest = await request('/manifest.webmanifest');
    expectStatus(manifest.status, 200, 'GET /manifest.webmanifest');
    expectIncludes(manifest.text, 'E-Tarkari', 'manifest name');
  });

  const failed = results.filter((result) => result.status === 'fail').length;
  const skipped = results.filter((result) => result.status === 'skip').length;
  process.stdout.write(
    `\n${results.length - failed - skipped} passed, ${failed} failed, ${skipped} skipped ` +
      `(base ${baseUrl})\n`,
  );
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch((error) => {
  process.stderr.write(`smoke-web: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
