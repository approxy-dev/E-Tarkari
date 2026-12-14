import type { PaymentRedirect } from '../../openapi/schemas/payments.schema.js';

/**
 * The eSewa auto-submit page (T11.06).
 *
 * eSewa initiation is a signed form the customer's browser must
 * POST. The web storefront builds that form itself from the
 * initiation response, but the mobile app can only open URLs
 * (`Linking.openURL` is a GET) — so the API serves this page,
 * which re-issues the form server-side (the webhook service
 * re-derives and re-signs it; nothing the caller sent is echoed
 * into the page beyond the server-derived fields) and submits it
 * immediately. The customer sees eSewa's payment page; this page
 * is a one-beat interstitial, bilingual in case scripts are off
 * and the button must be tapped.
 *
 * Every field name and value is HTML-attribute-escaped: the
 * fields are server-derived today, and the escaping keeps that
 * from becoming a load-bearing assumption. The controller pairs
 * the page with `Cache-Control: no-store`, `Referrer-Policy:
 * no-referrer` (the handoff URL carries the form signature; it
 * must not leak to eSewa as a referrer) and a CSP that allows
 * only the inline submit script and the form post to eSewa.
 */

function escapeAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function renderEsewaHandoffHtml(redirect: PaymentRedirect): string {
  const fields = Object.entries(redirect.fields ?? {})
    .map(
      ([name, value]) =>
        `      <input type="hidden" name="${escapeAttribute(name)}" value="${escapeAttribute(value)}">`,
    )
    .join('\n');
  return [
    '<!doctype html>',
    '<html lang="en">',
    '  <head>',
    '    <meta charset="utf-8">',
    '    <meta name="viewport" content="width=device-width, initial-scale=1">',
    '    <meta name="referrer" content="no-referrer">',
    '    <title>E-Tarkari — eSewa</title>',
    '  </head>',
    '  <body>',
    '    <p>Taking you to eSewa to finish paying…</p>',
    '    <p>भुक्तानी पूरा गर्न तपाईंलाई eSewa मा लगिँदैछ…</p>',
    `    <form id="esewa-handoff" method="post" action="${escapeAttribute(redirect.url)}" referrerpolicy="no-referrer">`,
    fields,
    '      <button type="submit">Continue to eSewa / eSewa मा जानुहोस्</button>',
    '    </form>',
    '    <script>document.getElementById("esewa-handoff").submit();</script>',
    '  </body>',
    '</html>',
    '',
  ].join('\n');
}

/** CSP for the handoff page: inline submit script + form post to eSewa only. */
export function esewaHandoffCsp(formUrl: string): string {
  let origin = 'https:';
  try {
    origin = new URL(formUrl).origin;
  } catch {
    // The adapter only ever returns the configured form URL; the
    // fallback keeps the header valid if it somehow is not one.
  }
  return `default-src 'none'; script-src 'unsafe-inline'; form-action ${origin}; base-uri 'none'`;
}
