import type { TimelineStepState } from './logic';

/**
 * Prop shapes shared by the web (`@etarkari/ui/web`) and React Native
 * (`@etarkari/ui/native`) primitives. Every user-visible string arrives
 * as a prop: components never hardcode copy, so EN/NE always comes from
 * the shared i18n dictionaries at the call site. Money arrives
 * pre-formatted by `@etarkari/shared/money` for the same reason.
 */

export type ButtonVariant = 'primary' | 'accent' | 'ghost' | 'danger';

export interface PriceProps {
  /** Formatted current price, e.g. "Rs. 85". */
  amount: string;
  /** Formatted struck-through comparison price, when on offer. */
  compareAt?: string;
  /** Unit suffix, e.g. "/ 1 kg". */
  unitLabel?: string;
  /** Discount badge text, e.g. "-24%". Caller computes via logic. */
  discountLabel?: string;
  size?: 'small' | 'medium' | 'large';
}

export interface RatingProps {
  /** 0–5; clamped for display. */
  value: number;
  /** e.g. "(2.3k sold)" — already localized/formatted. */
  countLabel?: string;
  /** Accessible name, e.g. t('rating.aria', { value }). */
  ariaLabel: string;
}

export interface ProductCardProps {
  imageUrl: string;
  imageAlt: string;
  name: string;
  /** Second-language name + unit line, e.g. "गोलभेंडा · 1 kg". */
  secondaryLabel?: string;
  price: PriceProps;
  rating?: RatingProps;
  addLabel: string;
  onAdd?: () => void;
  onPress?: () => void;
}

export interface StatCardProps {
  label: string;
  value: string;
  /** Change line with its comparison, e.g. "▲ 18% vs yesterday". */
  deltaLabel?: string;
  tone?: 'default' | 'dark' | 'warn';
}

export interface TimelineStep {
  label: string;
  detail?: string;
  state: TimelineStepState;
}

export interface PackageTimelineProps {
  steps: TimelineStep[];
  /** Accessible name for the list. */
  ariaLabel: string;
}

export interface ChipProps {
  label: string;
  selected?: boolean;
  onPress?: () => void;
}

export interface EmptyStateProps {
  title: string;
  body?: string;
  actionLabel?: string;
  onAction?: () => void;
}

export interface SkeletonProps {
  width?: number | string;
  height?: number;
  /** Accessible loading label; omit for purely decorative blocks. */
  ariaLabel?: string;
}
