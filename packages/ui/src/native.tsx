/**
 * React Native primitives (E-Tarkari + E-Rider apps). Same prop shapes
 * as `@etarkari/ui/web`; all copy arrives via props from shared i18n.
 * Every pressable meets the 44pt tap-target token.
 */
import { Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { TextInputProps } from 'react-native';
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
  fontSize,
  fontWeight,
  nativeFontDisplay,
  nativeFontFamily,
  radius,
  spacing,
  tapTarget,
} from './tokens';

export type * from './props';

export interface ButtonProps {
  label: string;
  variant?: ButtonVariant;
  disabled?: boolean;
  onPress?: () => void;
}

const buttonBg: Record<ButtonVariant, string> = {
  primary: colors.primary,
  accent: colors.orangeText,
  ghost: colors.surface,
  danger: colors.surface,
};
const buttonFg: Record<ButtonVariant, string> = {
  primary: colors.onPrimary,
  accent: colors.onPrimary,
  ghost: colors.primary,
  danger: colors.danger,
};

export function Button({ label, variant = 'primary', disabled = false, onPress }: ButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.button,
        {
          backgroundColor: buttonBg[variant],
          borderColor: variant === 'ghost' || variant === 'danger' ? colors.border : 'transparent',
          opacity: disabled ? 0.55 : 1,
        },
      ]}
    >
      <Text style={[styles.buttonLabel, { color: buttonFg[variant] }]}>{label}</Text>
    </Pressable>
  );
}

export interface InputProps extends Omit<TextInputProps, 'style'> {
  label: string;
  error?: string;
  hint?: string;
}

export function Input({ label, error, hint, ...rest }: InputProps) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        style={[styles.input, error !== undefined && styles.inputError]}
        {...rest}
      />
      {(error !== undefined || hint !== undefined) && (
        <Text style={[styles.fieldMsg, error !== undefined && styles.fieldMsgError]}>
          {error ?? hint}
        </Text>
      )}
    </View>
  );
}

export function Chip({ label, selected = false, onPress }: ChipProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.chip, selected && styles.chipSelected]}
    >
      <Text style={[styles.chipLabel, selected && styles.chipLabelSelected]}>{label}</Text>
    </Pressable>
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
    <View style={styles.priceRow}>
      <Text style={[styles.priceAmount, { fontSize: priceSizes[size] }]}>{amount}</Text>
      {compareAt !== undefined && <Text style={styles.priceCompare}>{compareAt}</Text>}
      {unitLabel !== undefined && <Text style={styles.priceUnit}>{unitLabel}</Text>}
      {discountLabel !== undefined && (
        <View style={styles.discountBadge}>
          <Text style={styles.discountLabel}>{discountLabel}</Text>
        </View>
      )}
    </View>
  );
}

export function Rating({ value, countLabel, ariaLabel }: RatingProps) {
  return (
    <View accessible accessibilityLabel={ariaLabel} style={styles.ratingRow}>
      <Text style={styles.stars}>
        {ratingStars(value).map((fill, i) => (
          <Text key={i} style={{ opacity: fill === 0 ? 0.3 : fill === 0.5 ? 0.65 : 1 }}>
            ★
          </Text>
        ))}
      </Text>
      <Text style={styles.ratingValue}>{value.toFixed(1)}</Text>
      {countLabel !== undefined && <Text style={styles.ratingCount}>{countLabel}</Text>}
    </View>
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
    <View style={styles.card}>
      <Pressable accessibilityRole="button" accessibilityLabel={name} onPress={onPress}>
        <Image source={{ uri: imageUrl }} accessibilityLabel={imageAlt} style={styles.cardImage} />
      </Pressable>
      <View style={styles.cardBody}>
        <Text style={styles.cardName} numberOfLines={2}>
          {name}
        </Text>
        {secondaryLabel !== undefined && <Text style={styles.cardSecondary}>{secondaryLabel}</Text>}
        {rating !== undefined && <Rating {...rating} />}
        <Price {...price} />
        <Pressable accessibilityRole="button" onPress={onAdd} style={styles.addButton}>
          <Text style={styles.addLabel}>{addLabel}</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function StatCard({ label, value, deltaLabel, tone = 'default' }: StatCardProps) {
  const dark = tone === 'dark';
  return (
    <View style={[styles.stat, dark && styles.statDark]}>
      <Text style={[styles.statLabel, dark && styles.statLabelDark]}>{label}</Text>
      <Text style={[styles.statValue, dark && styles.statValueDark]}>{value}</Text>
      {deltaLabel !== undefined && (
        <Text
          style={[
            styles.statDelta,
            dark && styles.statLabelDark,
            tone === 'warn' && styles.statDeltaWarn,
          ]}
        >
          {deltaLabel}
        </Text>
      )}
    </View>
  );
}

export function PackageTimeline({ steps, ariaLabel }: PackageTimelineProps) {
  return (
    <View accessible accessibilityLabel={ariaLabel}>
      {steps.map((step, i) => (
        <View key={i} style={styles.timelineRow}>
          <View style={styles.timelineRail}>
            <View
              style={[
                styles.timelineDot,
                step.state === 'done' && styles.timelineDotDone,
                step.state === 'now' && styles.timelineDotNow,
              ]}
            >
              <Text style={styles.timelineDotLabel}>
                {step.state === 'done' ? '✓' : step.state === 'now' ? '●' : ''}
              </Text>
            </View>
            {i < steps.length - 1 && (
              <View
                style={[styles.timelineLine, step.state === 'done' && styles.timelineLineDone]}
              />
            )}
          </View>
          <View style={styles.timelineText}>
            <Text style={styles.timelineLabel}>{step.label}</Text>
            {step.detail !== undefined && <Text style={styles.timelineDetail}>{step.detail}</Text>}
          </View>
        </View>
      ))}
    </View>
  );
}

export function Skeleton({ width = '100%', height = 16, ariaLabel }: SkeletonProps) {
  return (
    <View
      accessible={ariaLabel !== undefined}
      accessibilityLabel={ariaLabel}
      style={[styles.skeleton, { width: width as number, height }]}
    />
  );
}

export function EmptyState({ title, body, actionLabel, onAction }: EmptyStateProps) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>{title}</Text>
      {body !== undefined && <Text style={styles.emptyBody}>{body}</Text>}
      {actionLabel !== undefined && <Button label={actionLabel} onPress={onAction} />}
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: tapTarget,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: radius.control,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonLabel: {
    fontFamily: nativeFontFamily,
    fontSize: fontSize.bodyLarge,
    fontWeight: String(fontWeight.bold) as '700',
  },
  field: { gap: spacing.xs + 2 },
  fieldLabel: {
    fontFamily: nativeFontFamily,
    fontSize: fontSize.small,
    fontWeight: String(fontWeight.bold) as '700',
    color: colors.ink,
  },
  input: {
    minHeight: tapTarget,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.control,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    fontFamily: nativeFontFamily,
    fontSize: fontSize.bodyLarge,
    color: colors.ink,
  },
  inputError: { borderColor: colors.danger },
  fieldMsg: { fontFamily: nativeFontFamily, fontSize: fontSize.small, color: colors.muted },
  fieldMsgError: { color: colors.danger },
  chip: {
    minHeight: tapTarget,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    justifyContent: 'center',
  },
  chipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipLabel: {
    fontFamily: nativeFontFamily,
    fontSize: fontSize.body,
    fontWeight: String(fontWeight.semibold) as '600',
    color: colors.ink,
  },
  chipLabelSelected: { color: colors.onPrimary },
  priceRow: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, flexWrap: 'wrap' },
  priceAmount: {
    fontFamily: nativeFontFamily,
    color: colors.orangeText,
    fontWeight: String(fontWeight.extrabold) as '800',
  },
  priceCompare: {
    color: colors.muted,
    fontFamily: nativeFontFamily,
    fontSize: fontSize.small,
    textDecorationLine: 'line-through',
  },
  priceUnit: {
    color: colors.muted,
    fontFamily: nativeFontFamily,
    fontSize: fontSize.small,
    fontWeight: String(fontWeight.semibold) as '600',
  },
  discountBadge: {
    backgroundColor: colors.orangeText,
    borderRadius: radius.sm - 1,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  discountLabel: {
    color: colors.onPrimary,
    fontFamily: nativeFontFamily,
    fontSize: fontSize.caption,
    fontWeight: String(fontWeight.extrabold) as '800',
  },
  ratingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  stars: {
    fontFamily: nativeFontFamily,
    color: colors.orange,
    fontSize: fontSize.small,
    letterSpacing: 1,
  },
  ratingValue: {
    fontFamily: nativeFontFamily,
    fontSize: fontSize.small,
    fontWeight: String(fontWeight.bold) as '700',
    color: colors.ink,
  },
  ratingCount: { fontFamily: nativeFontFamily, fontSize: fontSize.small, color: colors.muted },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
    overflow: 'hidden',
  },
  cardImage: { width: '100%', height: 132 },
  cardBody: { padding: spacing.md, gap: spacing.xs },
  cardName: {
    fontFamily: nativeFontFamily,
    fontSize: fontSize.bodyLarge - 1,
    fontWeight: String(fontWeight.bold) as '700',
    color: colors.ink,
  },
  cardSecondary: { fontFamily: nativeFontFamily, fontSize: fontSize.small, color: colors.muted },
  addButton: {
    minHeight: tapTarget,
    marginTop: spacing.sm,
    backgroundColor: colors.primary,
    borderRadius: radius.control - 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addLabel: {
    color: colors.onPrimary,
    fontFamily: nativeFontFamily,
    fontSize: fontSize.body,
    fontWeight: String(fontWeight.bold) as '700',
  },
  stat: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.panel - 1,
    padding: spacing.xl - 2,
  },
  statDark: { backgroundColor: colors.primary, borderWidth: 0 },
  statLabel: {
    fontFamily: nativeFontFamily,
    fontSize: fontSize.small,
    fontWeight: String(fontWeight.bold) as '700',
    color: colors.muted,
  },
  statLabelDark: { color: '#DCEFD2' },
  statValue: {
    fontFamily: nativeFontDisplay,
    fontSize: 27,
    fontWeight: String(fontWeight.extrabold) as '800',
    letterSpacing: -0.5,
    color: colors.ink,
    marginVertical: spacing.xs,
  },
  statValueDark: { color: colors.onPrimary },
  statDelta: {
    fontFamily: nativeFontFamily,
    fontSize: fontSize.small,
    fontWeight: String(fontWeight.semibold) as '600',
    color: colors.freshText,
  },
  statDeltaWarn: { color: colors.orangeText },
  timelineRow: { flexDirection: 'row', gap: spacing.lg - 1 },
  timelineRail: { alignItems: 'center' },
  timelineDot: {
    width: 27,
    height: 27,
    borderRadius: 14,
    backgroundColor: '#E4EBE1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  timelineDotDone: { backgroundColor: colors.primary },
  timelineDotNow: { backgroundColor: colors.orangeText },
  timelineDotLabel: {
    color: colors.onPrimary,
    fontFamily: nativeFontFamily,
    fontSize: 13,
    fontWeight: String(fontWeight.extrabold) as '800',
  },
  timelineLine: { width: 3, flex: 1, minHeight: 24, backgroundColor: '#E4EBE1' },
  timelineLineDone: { backgroundColor: colors.fresh },
  timelineText: { paddingBottom: spacing.xl - 1, flex: 1 },
  timelineLabel: {
    fontFamily: nativeFontFamily,
    fontSize: fontSize.bodyLarge,
    fontWeight: String(fontWeight.bold) as '700',
    color: colors.ink,
  },
  timelineDetail: {
    fontFamily: nativeFontFamily,
    fontSize: fontSize.small,
    color: colors.muted,
    marginTop: 2,
  },
  skeleton: { borderRadius: radius.sm, backgroundColor: '#E4EBE1' },
  empty: { alignItems: 'center', padding: spacing.xxxl, gap: spacing.md },
  emptyTitle: {
    fontFamily: nativeFontFamily,
    fontSize: fontSize.title,
    fontWeight: String(fontWeight.bold) as '700',
    color: colors.ink,
    textAlign: 'center',
  },
  emptyBody: {
    fontFamily: nativeFontFamily,
    fontSize: fontSize.body,
    color: colors.muted,
    textAlign: 'center',
    lineHeight: 21,
  },
});
