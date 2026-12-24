/**
 * Web primitives (customer store + admin console). Token-styled inline
 * so they work with or without Tailwind; layout stays at the call site.
 * All copy arrives via props (shared i18n), never hardcoded here.
 */
import type { CSSProperties, InputHTMLAttributes, ReactNode } from 'react';
import { ratingStars } from './logic';
import type {
  ButtonVariant,
  ChipProps,
  EmptyStateProps,
  PackageTimelineProps,
  PriceProps,
  ProductCardProps,
  RatingProps,
  SkeletonProps,
  StatCardProps,
} from './props';
import {
  colors,
  elevation,
  fontDisplay,
  fontFamily,
  fontSize,
  fontWeight,
  radius,
  spacing,
  tapTarget,
} from './tokens';

export type * from './props';

const base: CSSProperties = { fontFamily, color: colors.ink, boxSizing: 'border-box' };

export interface ButtonProps {
  label: string;
  variant?: ButtonVariant;
  disabled?: boolean;
  type?: 'button' | 'submit';
  onClick?: () => void;
}

const buttonColors: Record<ButtonVariant, CSSProperties> = {
  primary: { background: colors.primary, color: colors.onPrimary, border: '1px solid transparent' },
  accent: {
    background: colors.orangeText,
    color: colors.onPrimary,
    border: '1px solid transparent',
  },
  ghost: {
    background: colors.surface,
    color: colors.primary,
    border: `1.5px solid ${colors.border}`,
  },
  danger: {
    background: colors.surface,
    color: colors.danger,
    border: `1.5px solid ${colors.border}`,
  },
};

export function Button({
  label,
  variant = 'primary',
  disabled,
  type = 'button',
  onClick,
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      style={{
        ...base,
        ...buttonColors[variant],
        minHeight: tapTarget,
        padding: `${spacing.md}px ${spacing.xl}px`,
        borderRadius: radius.control,
        fontSize: fontSize.bodyLarge,
        fontWeight: fontWeight.bold,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.55 : 1,
      }}
    >
      {label}
    </button>
  );
}

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'style'> {
  label: string;
  error?: string;
  hint?: string;
}

export function Input({ label, error, hint, id, ...rest }: InputProps) {
  const inputId = id ?? `et-input-${label.replace(/\s+/g, '-').toLowerCase()}`;
  return (
    <div style={{ ...base, display: 'flex', flexDirection: 'column', gap: spacing.xs + 2 }}>
      <label htmlFor={inputId} style={{ fontSize: fontSize.small, fontWeight: fontWeight.bold }}>
        {label}
      </label>
      <input
        id={inputId}
        aria-invalid={error !== undefined}
        aria-describedby={error !== undefined || hint !== undefined ? `${inputId}-msg` : undefined}
        style={{
          ...base,
          minHeight: tapTarget,
          padding: `${spacing.md}px ${spacing.lg}px`,
          borderRadius: radius.control,
          border: `1.5px solid ${error !== undefined ? colors.danger : colors.border}`,
          background: colors.surface,
          fontSize: fontSize.bodyLarge,
        }}
        {...rest}
      />
      {(error !== undefined || hint !== undefined) && (
        <span
          id={`${inputId}-msg`}
          role={error !== undefined ? 'alert' : undefined}
          style={{
            fontSize: fontSize.small,
            color: error !== undefined ? colors.danger : colors.muted,
          }}
        >
          {error ?? hint}
        </span>
      )}
    </div>
  );
}

export function Chip({ label, selected = false, onPress }: ChipProps) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onPress}
      style={{
        ...base,
        minHeight: tapTarget,
        padding: `${spacing.sm}px ${spacing.lg}px`,
        borderRadius: radius.pill,
        border: `1px solid ${selected ? colors.primary : colors.border}`,
        background: selected ? colors.primary : colors.surface,
        color: selected ? colors.onPrimary : colors.ink,
        fontSize: fontSize.body,
        fontWeight: fontWeight.semibold,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      }}
    >
      {label}
    </button>
  );
}

const priceSizes = { small: fontSize.body, medium: fontSize.bodyLarge + 1, large: 28 } as const;

export function Price({
  amount,
  compareAt,
  unitLabel,
  discountLabel,
  size = 'medium',
}: PriceProps) {
  return (
    <span
      style={{
        ...base,
        display: 'inline-flex',
        alignItems: 'baseline',
        gap: spacing.sm,
        flexWrap: 'wrap',
      }}
    >
      <strong
        style={{
          color: colors.orangeText,
          fontSize: priceSizes[size],
          fontWeight: fontWeight.extrabold,
        }}
      >
        {amount}
      </strong>
      {compareAt !== undefined && (
        <s style={{ color: colors.muted, fontSize: fontSize.small }}>{compareAt}</s>
      )}
      {unitLabel !== undefined && (
        <span
          style={{ color: colors.muted, fontSize: fontSize.small, fontWeight: fontWeight.semibold }}
        >
          {unitLabel}
        </span>
      )}
      {discountLabel !== undefined && (
        <span
          style={{
            background: colors.orangeText,
            color: colors.onPrimary,
            fontSize: fontSize.caption,
            fontWeight: fontWeight.extrabold,
            padding: `2px ${spacing.sm}px`,
            borderRadius: radius.sm - 1,
          }}
        >
          {discountLabel}
        </span>
      )}
    </span>
  );
}

export function Rating({ value, countLabel, ariaLabel }: RatingProps) {
  const stars = ratingStars(value);
  return (
    <span
      role="img"
      aria-label={ariaLabel}
      style={{
        ...base,
        display: 'inline-flex',
        alignItems: 'center',
        gap: spacing.xs,
        fontSize: fontSize.small,
      }}
    >
      <span aria-hidden="true" style={{ color: colors.orange, letterSpacing: 1 }}>
        {stars.map((fill, i) => (
          <span key={i} style={{ opacity: fill === 0 ? 0.3 : fill === 0.5 ? 0.65 : 1 }}>
            ★
          </span>
        ))}
      </span>
      <strong>{value.toFixed(1)}</strong>
      {countLabel !== undefined && <span style={{ color: colors.muted }}>{countLabel}</span>}
    </span>
  );
}

export function ProductCard({
  imageUrl,
  imageAlt,
  name,
  secondaryLabel,
  price,
  rating,
  addLabel,
  onAdd,
  onPress,
}: ProductCardProps) {
  return (
    <article
      style={{
        ...base,
        background: colors.surface,
        border: `1px solid ${colors.border}`,
        borderRadius: radius.card,
        overflow: 'hidden',
        boxShadow: elevation.card,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <button
        type="button"
        onClick={onPress}
        aria-label={name}
        style={{
          border: 0,
          padding: 0,
          background: 'none',
          cursor: onPress ? 'pointer' : 'default',
        }}
      >
        <img
          src={imageUrl}
          alt={imageAlt}
          style={{ width: '100%', height: 132, objectFit: 'cover', display: 'block' }}
        />
      </button>
      <div
        style={{
          padding: spacing.md,
          display: 'flex',
          flexDirection: 'column',
          gap: spacing.xs,
          flex: 1,
        }}
      >
        <h3
          style={{
            margin: 0,
            fontFamily: fontDisplay,
            fontSize: fontSize.bodyLarge - 1,
            fontWeight: fontWeight.bold,
          }}
        >
          {name}
        </h3>
        {secondaryLabel !== undefined && (
          <p style={{ margin: 0, color: colors.muted, fontSize: fontSize.small }}>
            {secondaryLabel}
          </p>
        )}
        {rating !== undefined && <Rating {...rating} />}
        <Price {...price} />
        <button
          type="button"
          onClick={onAdd}
          style={{
            ...base,
            marginTop: 'auto',
            minHeight: tapTarget,
            background: colors.primary,
            color: colors.onPrimary,
            border: 0,
            borderRadius: radius.control - 1,
            fontSize: fontSize.body,
            fontWeight: fontWeight.bold,
            cursor: 'pointer',
          }}
        >
          {addLabel}
        </button>
      </div>
    </article>
  );
}

export function StatCard({ label, value, deltaLabel, tone = 'default' }: StatCardProps) {
  const dark = tone === 'dark';
  return (
    <div
      style={{
        ...base,
        background: dark
          ? `linear-gradient(135deg, ${colors.deep}, ${colors.primary})`
          : colors.surface,
        color: dark ? colors.onPrimary : colors.ink,
        border: dark ? 0 : `1px solid ${colors.border}`,
        borderRadius: radius.panel - 1,
        padding: spacing.xl - 2,
      }}
    >
      <span
        style={{
          fontSize: fontSize.small,
          fontWeight: fontWeight.bold,
          color: dark ? '#DCEFD2' : colors.muted,
        }}
      >
        {label}
      </span>
      <div
        style={{
          fontFamily: fontDisplay,
          fontSize: 27,
          fontWeight: fontWeight.extrabold,
          letterSpacing: -0.5,
          margin: `${spacing.sm}px 0 ${spacing.xs}px`,
        }}
      >
        {value}
      </div>
      {deltaLabel !== undefined && (
        <span
          style={{
            fontSize: fontSize.small,
            fontWeight: fontWeight.semibold,
            color: dark ? '#DCEFD2' : tone === 'warn' ? colors.orangeText : colors.freshText,
          }}
        >
          {deltaLabel}
        </span>
      )}
    </div>
  );
}

export function PackageTimeline({ steps, ariaLabel }: PackageTimelineProps) {
  return (
    <ol aria-label={ariaLabel} style={{ ...base, listStyle: 'none', margin: 0, padding: 0 }}>
      {steps.map((step, i) => (
        <li key={i} style={{ display: 'flex', gap: spacing.lg - 1 }}>
          <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <span
              aria-hidden="true"
              style={{
                width: 27,
                height: 27,
                borderRadius: '50%',
                flex: 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 13,
                fontWeight: fontWeight.extrabold,
                color: colors.onPrimary,
                background:
                  step.state === 'done'
                    ? colors.primary
                    : step.state === 'now'
                      ? colors.orangeText
                      : '#E4EBE1',
                boxShadow: step.state === 'now' ? `0 0 0 6px ${colors.orangeSoft}` : undefined,
              }}
            >
              {step.state === 'done' ? '✓' : step.state === 'now' ? '●' : ''}
            </span>
            {i < steps.length - 1 && (
              <span
                aria-hidden="true"
                style={{
                  width: 3,
                  flex: 1,
                  minHeight: 24,
                  background: step.state === 'done' ? colors.fresh : '#E4EBE1',
                }}
              />
            )}
          </span>
          <span style={{ paddingBottom: spacing.xl - 1 }}>
            <strong style={{ display: 'block', fontSize: fontSize.bodyLarge }}>{step.label}</strong>
            {step.detail !== undefined && (
              <span style={{ color: colors.muted, fontSize: fontSize.small }}>{step.detail}</span>
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function Skeleton({ width = '100%', height = 16, ariaLabel }: SkeletonProps) {
  return (
    <div
      role={ariaLabel !== undefined ? 'status' : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel === undefined}
      style={{ width, height, borderRadius: radius.sm, background: '#E4EBE1' }}
    />
  );
}

export function EmptyState({ title, body, actionLabel, onAction }: EmptyStateProps) {
  return (
    <div style={{ ...base, textAlign: 'center', padding: `${spacing.xxxl}px ${spacing.xl}px` }}>
      <h3 style={{ margin: 0, fontFamily: fontDisplay, fontSize: fontSize.title }}>{title}</h3>
      {body !== undefined && (
        <p
          style={{
            color: colors.muted,
            fontSize: fontSize.body,
            lineHeight: 1.55,
            margin: `${spacing.sm}px 0 ${spacing.lg}px`,
          }}
        >
          {body}
        </p>
      )}
      {actionLabel !== undefined && <Button label={actionLabel} onClick={onAction} />}
    </div>
  );
}

export function Card({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        ...base,
        background: colors.surface,
        border: `1px solid ${colors.border}`,
        borderRadius: radius.panel,
        padding: spacing.xl,
        boxShadow: elevation.card,
      }}
    >
      {children}
    </div>
  );
}
