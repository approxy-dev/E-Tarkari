import type { MetadataRoute } from 'next';
import { buildRobots } from '../lib/seo';

/**
 * robots.txt (T8.08): public storefront crawlable, private surfaces
 * (account/checkout/cart/orders/login/register in both locales, `/api/`, the 404
 * rewrite target) disallowed, sitemap advertised. Content is the pure
 * `buildRobots` in `lib/seo` so it is unit-tested; this file is only
 * the Next metadata-route seam.
 */
export default function robots(): MetadataRoute.Robots {
  return buildRobots();
}
