import { notFound } from 'next/navigation';
import { SectionPlaceholder } from '../../../components/section-placeholder';
import { NAV_SECTIONS, sectionById } from '../../../lib/nav';

/**
 * Placeholder route for every nav section whose screens land in a
 * later Phase 9 task (T9.01). Static routes (`/dashboard`, and each
 * section as its task lands) take precedence over this dynamic
 * segment; unknown segments 404. Access (role/membership) is checked
 * in the placeholder component, so a hidden section typed by URL
 * answers forbidden, not content.
 */
/** Only registry sections exist; anything else is a real 404, not a shell. */
export const dynamicParams = false;

export function generateStaticParams(): Array<{ section: string }> {
  return NAV_SECTIONS.filter((section) => section.id !== 'dashboard').map((section) => ({
    section: section.id,
  }));
}

export default async function SectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (sectionById(section) === null || section === 'dashboard') notFound();
  return <SectionPlaceholder sectionId={section} />;
}
