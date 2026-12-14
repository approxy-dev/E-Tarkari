import type { OrderIssueCategory } from '@etarkari/shared/constants';
import { t } from '@etarkari/shared/i18n';

/**
 * Support basics decisions (T7.09), recorded in
 * `docs/phase7-notes.md` §9. Pure rules only; SQL lives in
 * `support.repository.ts`.
 *
 * There is no ticket table in the pilot (roadmap §14): a report
 * is an `order.report_issue` audit row (the durable record, the
 * customer's reference id, the dedupe source, the admin queue's
 * count) plus an in-app notification to every live admin. The
 * customer's free-text description lives ONLY in that audit
 * payload — notification params are an allowlist with no
 * free-text key (T7.06), and a lock screen is no place for it
 * either. Admins read it through audit browsing (T7.05).
 */

/** Description bound: enough for the story, not an essay or a paste dump. */
export const MAX_ISSUE_DESCRIPTION_LENGTH = 1000;

/**
 * The description as stored: trimmed, control characters
 * stripped (newlines and tabs kept — a short list is legitimate
 * formatting), never logged anywhere. The schema enforces the
 * length on the raw input; this normalisation only removes
 * characters no reader needs, so the stored text can be
 * shorter than what was sent, never longer.
 */
export function normalizeIssueDescription(raw: string): string {
  // eslint-disable-next-line no-control-regex -- stripping them is the point
  return raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
}

/**
 * The notification dedupe key for one report instance: order +
 * category + the Asia/Kathmandu calendar day the report was
 * filed (`day` is `YYYY-MM-DD` as judged in SQL, so the key and
 * the audit dedupe window cannot disagree about which day it
 * is). The notification service appends `:<userId>:<channel>`,
 * so every admin gets exactly one row per report even if the
 * enqueue were replayed; the audit-row check under the order
 * row lock is what makes the report itself idempotent.
 */
export function issueReportDedupeKey(
  orderId: string,
  category: OrderIssueCategory,
  day: string,
): string {
  return `order.issue:${orderId}:${category}:${day}`;
}

/**
 * The category label in both languages, for the notification's
 * `<name>En`/`<name>Ne` pair collapse: each admin reads the
 * category in their own `preferred_language`, from the same
 * `support.issueCategory.*` strings the customer picker renders.
 */
export function issueCategoryLabels(category: OrderIssueCategory): { en: string; ne: string } {
  return {
    en: t(`support.issueCategory.${category}`, 'en'),
    ne: t(`support.issueCategory.${category}`, 'ne'),
  };
}
