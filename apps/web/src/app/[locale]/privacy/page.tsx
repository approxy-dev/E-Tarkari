import type { Metadata } from 'next';
import { LegalPage, legalMetadata } from '../../../components/legal-page';

/**
 * /{locale}/privacy (T11.08) — draft pending owner/legal sign-off;
 * see components/legal-page.tsx and docs/policy-signoff.md.
 * Force-dynamic like Help: the support line reads the published
 * support phone from GET /app/config at request time.
 */
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  return legalMetadata('privacy', params);
}

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  return <LegalPage document="privacy" params={params} />;
}
