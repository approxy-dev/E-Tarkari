import { StyleSheet, View, type ColorValue } from 'react-native';

/**
 * Vector-style icons drawn with plain Views (borders/shapes).
 *
 * Phone-test defect (2026-12-16): tab-bar icons rendered as tofu
 * boxes on Boss's real device because no icon font was bundled
 * and the platform default glyphs are missing there. These icons
 * depend on no font, emoji or native module, so they render
 * identically on every device. Each icon is drawn in a 24×24 box
 * and scaled by `size`; `color` is the stroke/fill colour.
 */
export interface IconProps {
  color: ColorValue;
  size?: number;
}

function Box({ size, children }: { size: number; children: React.ReactNode }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
    >
      <View style={{ width: 24, height: 24, transform: [{ scale: size / 24 }] }}>{children}</View>
    </View>
  );
}

const abs = StyleSheet.create({
  a: { position: 'absolute' },
});

export function HomeIcon({ color, size = 24 }: IconProps) {
  return (
    <Box size={size}>
      <View
        style={[
          abs.a,
          {
            left: 4,
            top: 3,
            width: 16,
            height: 16,
            borderTopWidth: 2.4,
            borderLeftWidth: 2.4,
            borderColor: color,
            transform: [{ rotate: '45deg' }],
          },
        ]}
      />
      <View
        style={[
          abs.a,
          {
            left: 5,
            top: 11,
            width: 14,
            height: 10,
            borderLeftWidth: 2.4,
            borderRightWidth: 2.4,
            borderBottomWidth: 2.4,
            borderColor: color,
          },
        ]}
      />
      <View
        style={[
          abs.a,
          { left: 10, top: 15, width: 4, height: 6, backgroundColor: color, borderRadius: 1 },
        ]}
      />
    </Box>
  );
}

export function StoreIcon({ color, size = 24 }: IconProps) {
  return (
    <Box size={size}>
      <View
        style={[
          abs.a,
          {
            left: 3,
            top: 4,
            width: 18,
            height: 6,
            borderWidth: 2.4,
            borderColor: color,
            borderBottomLeftRadius: 4,
            borderBottomRightRadius: 4,
          },
        ]}
      />
      <View
        style={[
          abs.a,
          {
            left: 5,
            top: 10,
            width: 14,
            height: 11,
            borderLeftWidth: 2.4,
            borderRightWidth: 2.4,
            borderBottomWidth: 2.4,
            borderColor: color,
          },
        ]}
      />
      <View
        style={[
          abs.a,
          { left: 10, top: 14, width: 4, height: 7, backgroundColor: color, borderRadius: 1 },
        ]}
      />
    </Box>
  );
}

export function HeartIcon({ color, size = 24, filled = false }: IconProps & { filled?: boolean }) {
  const fill = filled ? color : 'transparent';
  return (
    <Box size={size}>
      <View
        style={[
          abs.a,
          {
            left: 3,
            top: 4,
            width: 9,
            height: 9,
            borderRadius: 5,
            borderWidth: 2.2,
            borderColor: color,
            backgroundColor: fill,
          },
        ]}
      />
      <View
        style={[
          abs.a,
          {
            left: 12,
            top: 4,
            width: 9,
            height: 9,
            borderRadius: 5,
            borderWidth: 2.2,
            borderColor: color,
            backgroundColor: fill,
          },
        ]}
      />
      <View
        style={[
          abs.a,
          {
            left: 5.5,
            top: 8,
            width: 13,
            height: 13,
            borderRightWidth: 2.2,
            borderBottomWidth: 2.2,
            borderColor: color,
            backgroundColor: fill,
            transform: [{ rotate: '45deg' }],
          },
        ]}
      />
    </Box>
  );
}

export function CartIcon({ color, size = 24 }: IconProps) {
  return (
    <Box size={size}>
      <View
        style={[
          abs.a,
          { left: 1, top: 3, width: 5, height: 2.4, backgroundColor: color, borderRadius: 1 },
        ]}
      />
      <View
        style={[
          abs.a,
          {
            left: 5,
            top: 5,
            width: 16,
            height: 11,
            borderLeftWidth: 2.4,
            borderRightWidth: 2.4,
            borderBottomWidth: 2.4,
            borderColor: color,
            borderBottomLeftRadius: 3,
            borderBottomRightRadius: 3,
            transform: [{ skewX: '-8deg' }],
          },
        ]}
      />
      <View
        style={[
          abs.a,
          { left: 7, top: 19, width: 4, height: 4, borderRadius: 2, backgroundColor: color },
        ]}
      />
      <View
        style={[
          abs.a,
          { left: 16, top: 19, width: 4, height: 4, borderRadius: 2, backgroundColor: color },
        ]}
      />
    </Box>
  );
}

export function OrdersIcon({ color, size = 24 }: IconProps) {
  return (
    <Box size={size}>
      <View
        style={[
          abs.a,
          {
            left: 5,
            top: 3,
            width: 14,
            height: 18,
            borderWidth: 2.4,
            borderColor: color,
            borderRadius: 2,
          },
        ]}
      />
      {[8, 12, 16].map((top) => (
        <View
          key={top}
          style={[
            abs.a,
            { left: 8.5, top, width: 7, height: 2.2, backgroundColor: color, borderRadius: 1 },
          ]}
        />
      ))}
    </Box>
  );
}

export function AccountIcon({ color, size = 24 }: IconProps) {
  return (
    <Box size={size}>
      <View
        style={[
          abs.a,
          {
            left: 8,
            top: 3,
            width: 8,
            height: 8,
            borderRadius: 4,
            borderWidth: 2.4,
            borderColor: color,
          },
        ]}
      />
      <View
        style={[
          abs.a,
          {
            left: 4,
            top: 13,
            width: 16,
            height: 9,
            borderTopLeftRadius: 8,
            borderTopRightRadius: 8,
            borderWidth: 2.4,
            borderBottomWidth: 0,
            borderColor: color,
          },
        ]}
      />
    </Box>
  );
}

export function PackageIcon({ color, size = 24 }: IconProps) {
  return (
    <Box size={size}>
      <View
        style={[
          abs.a,
          {
            left: 3,
            top: 6,
            width: 18,
            height: 15,
            borderWidth: 2.4,
            borderColor: color,
            borderRadius: 2,
          },
        ]}
      />
      <View style={[abs.a, { left: 3, top: 11, width: 18, height: 2.2, backgroundColor: color }]} />
      <View style={[abs.a, { left: 11, top: 6, width: 2.2, height: 5, backgroundColor: color }]} />
    </Box>
  );
}

export function EarningsIcon({ color, size = 24 }: IconProps) {
  return (
    <Box size={size}>
      <View
        style={[
          abs.a,
          {
            left: 3,
            top: 3,
            width: 18,
            height: 18,
            borderRadius: 9,
            borderWidth: 2.4,
            borderColor: color,
          },
        ]}
      />
      <View
        style={[
          abs.a,
          {
            left: 8,
            top: 8,
            width: 8,
            height: 8,
            borderRadius: 4,
            borderWidth: 2,
            borderColor: color,
          },
        ]}
      />
    </Box>
  );
}

export function CheckIcon({ color, size = 16 }: IconProps) {
  return (
    <Box size={size}>
      <View
        style={[
          abs.a,
          {
            left: 6,
            top: 3,
            width: 9,
            height: 15,
            borderRightWidth: 3.4,
            borderBottomWidth: 3.4,
            borderColor: color,
            transform: [{ rotate: '42deg' }],
          },
        ]}
      />
    </Box>
  );
}

export function StarIcon({ color, size = 24, filled = false }: IconProps & { filled?: boolean }) {
  const fill = filled ? color : 'transparent';
  return (
    <Box size={size}>
      <View
        style={[
          abs.a,
          {
            left: 4,
            top: 2,
            width: 0,
            height: 0,
            borderLeftWidth: 8,
            borderRightWidth: 8,
            borderBottomWidth: 14,
            borderLeftColor: 'transparent',
            borderRightColor: 'transparent',
            borderBottomColor: filled ? color : 'transparent',
          },
        ]}
      />
      <View
        style={[
          abs.a,
          {
            left: 4,
            top: 8,
            width: 0,
            height: 0,
            borderLeftWidth: 8,
            borderRightWidth: 8,
            borderTopWidth: 14,
            borderLeftColor: 'transparent',
            borderRightColor: 'transparent',
            borderTopColor: fill,
            opacity: filled ? 0.85 : 1,
          },
        ]}
      />
      {!filled ? (
        <View
          style={[
            abs.a,
            {
              left: 7,
              top: 5,
              width: 10,
              height: 10,
              borderTopWidth: 2,
              borderLeftWidth: 2,
              borderColor: color,
              transform: [{ rotate: '45deg' }],
            },
          ]}
        />
      ) : null}
    </Box>
  );
}

/** Timeline marker: check in a filled disc / current dot / hollow ring. */
export function TimelineMarker({
  state,
  color,
  mutedColor,
}: {
  state: 'done' | 'current' | 'upcoming' | 'terminal';
  color: ColorValue;
  mutedColor: ColorValue;
}) {
  if (state === 'done' || state === 'terminal') {
    return (
      <View
        style={{
          width: 20,
          height: 20,
          borderRadius: 10,
          backgroundColor: color,
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        <CheckIcon color="#FFFFFF" size={12} />
      </View>
    );
  }
  if (state === 'current') {
    return (
      <View
        style={{
          width: 20,
          height: 20,
          borderRadius: 10,
          borderWidth: 2,
          borderColor: color,
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
      </View>
    );
  }
  return (
    <View
      style={{
        width: 20,
        height: 20,
        borderRadius: 10,
        borderWidth: 2,
        borderColor: mutedColor,
        flexShrink: 0,
      }}
    />
  );
}

/** Five-star row (filled up to `rating`), drawn — never glyph text. */
export function RatingStars({
  rating,
  color,
  mutedColor,
  size = 18,
}: {
  rating: number;
  color: ColorValue;
  mutedColor: ColorValue;
  size?: number;
}) {
  return (
    <View style={{ flexDirection: 'row', gap: 2 }}>
      {[1, 2, 3, 4, 5].map((star) => (
        <StarIcon
          key={star}
          color={star <= rating ? color : mutedColor}
          size={size}
          filled={star <= rating}
        />
      ))}
    </View>
  );
}

/** Wallet (dashboard earnings eyebrow / deposit cash). */
export function WalletIcon({ color, size = 24 }: IconProps) {
  return (
    <Box size={size}>
      <View
        style={[
          abs.a,
          {
            left: 3,
            top: 6,
            width: 18,
            height: 13,
            borderWidth: 2.2,
            borderColor: color,
            borderRadius: 3,
          },
        ]}
      />
      <View
        style={[
          abs.a,
          { left: 15, top: 11, width: 4, height: 4, borderRadius: 2, backgroundColor: color },
        ]}
      />
      <View
        style={[
          abs.a,
          { left: 6, top: 3, width: 12, height: 3, borderTopWidth: 2.2, borderColor: color },
        ]}
      />
    </Box>
  );
}

/** Rising chart (Earnings tab, sheet style). */
export function ChartIcon({ color, size = 24 }: IconProps) {
  return (
    <Box size={size}>
      <View
        style={[
          abs.a,
          { left: 3, top: 3, width: 2.2, height: 17, backgroundColor: color, borderRadius: 1 },
        ]}
      />
      <View
        style={[
          abs.a,
          { left: 3, top: 19, width: 18, height: 2.2, backgroundColor: color, borderRadius: 1 },
        ]}
      />
      <View
        style={[
          abs.a,
          {
            left: 7,
            top: 13,
            width: 9,
            height: 9,
            borderTopWidth: 2.4,
            borderRightWidth: 2.4,
            borderColor: color,
            transform: [{ rotate: '-18deg' }],
          },
        ]}
      />
      <View
        style={[
          abs.a,
          {
            left: 15,
            top: 4,
            width: 6,
            height: 6,
            borderTopWidth: 2.4,
            borderRightWidth: 2.4,
            borderColor: color,
          },
        ]}
      />
    </Box>
  );
}

/** Document sheet (account Documents row). */
export function DocIcon({ color, size = 24 }: IconProps) {
  return (
    <Box size={size}>
      <View
        style={[
          abs.a,
          {
            left: 6,
            top: 3,
            width: 12,
            height: 18,
            borderWidth: 2.2,
            borderColor: color,
            borderRadius: 2,
          },
        ]}
      />
      <View style={[abs.a, { left: 9, top: 9, width: 6, height: 2, backgroundColor: color }]} />
      <View style={[abs.a, { left: 9, top: 13, width: 6, height: 2, backgroundColor: color }]} />
    </Box>
  );
}

/** Scooter/bike (vehicle row + vehicle selection). */
export function VehicleIcon({ color, size = 24 }: IconProps) {
  return (
    <Box size={size}>
      <View
        style={[
          abs.a,
          {
            left: 2,
            top: 14,
            width: 7,
            height: 7,
            borderRadius: 4,
            borderWidth: 2.2,
            borderColor: color,
          },
        ]}
      />
      <View
        style={[
          abs.a,
          {
            left: 15,
            top: 14,
            width: 7,
            height: 7,
            borderRadius: 4,
            borderWidth: 2.2,
            borderColor: color,
          },
        ]}
      />
      <View
        style={[
          abs.a,
          {
            left: 6,
            top: 8,
            width: 10,
            height: 7,
            borderTopWidth: 2.4,
            borderRightWidth: 2.4,
            borderColor: color,
            transform: [{ rotate: '24deg' }],
          },
        ]}
      />
      <View
        style={[
          abs.a,
          { left: 3, top: 6, width: 7, height: 2.4, backgroundColor: color, borderRadius: 1 },
        ]}
      />
    </Box>
  );
}

/** Bank/building (payout + deposit method). */
export function BankIcon({ color, size = 24 }: IconProps) {
  return (
    <Box size={size}>
      <View
        style={[
          abs.a,
          {
            left: 5,
            top: 3,
            width: 14,
            height: 14,
            borderTopWidth: 2.4,
            borderLeftWidth: 2.4,
            borderColor: color,
            transform: [{ rotate: '45deg' }],
          },
        ]}
      />
      <View style={[abs.a, { left: 6, top: 11, width: 2.4, height: 7, backgroundColor: color }]} />
      <View style={[abs.a, { left: 11, top: 11, width: 2.4, height: 7, backgroundColor: color }]} />
      <View style={[abs.a, { left: 16, top: 11, width: 2.4, height: 7, backgroundColor: color }]} />
      <View
        style={[
          abs.a,
          { left: 3, top: 19, width: 18, height: 2.4, backgroundColor: color, borderRadius: 1 },
        ]}
      />
    </Box>
  );
}

/** Bell (notification preferences row). */
export function BellIcon({ color, size = 24 }: IconProps) {
  return (
    <Box size={size}>
      <View
        style={[
          abs.a,
          {
            left: 6,
            top: 4,
            width: 12,
            height: 13,
            borderTopLeftRadius: 7,
            borderTopRightRadius: 7,
            borderWidth: 2.2,
            borderBottomWidth: 0,
            borderColor: color,
          },
        ]}
      />
      <View
        style={[
          abs.a,
          { left: 4, top: 16, width: 16, height: 2.4, backgroundColor: color, borderRadius: 1 },
        ]}
      />
      <View
        style={[
          abs.a,
          { left: 10, top: 19, width: 4, height: 4, borderRadius: 2, backgroundColor: color },
        ]}
      />
    </Box>
  );
}

/** Globe (language row). */
export function GlobeIcon({ color, size = 24 }: IconProps) {
  return (
    <Box size={size}>
      <View
        style={[
          abs.a,
          {
            left: 3,
            top: 3,
            width: 18,
            height: 18,
            borderRadius: 9,
            borderWidth: 2.2,
            borderColor: color,
          },
        ]}
      />
      <View style={[abs.a, { left: 3, top: 11, width: 18, height: 2, backgroundColor: color }]} />
      <View
        style={[
          abs.a,
          {
            left: 8,
            top: 3,
            width: 8,
            height: 18,
            borderRadius: 4,
            borderLeftWidth: 2,
            borderRightWidth: 2,
            borderColor: color,
          },
        ]}
      />
    </Box>
  );
}

/** Phone/support (support row). */
export function SupportIcon({ color, size = 24 }: IconProps) {
  return (
    <Box size={size}>
      <View
        style={[
          abs.a,
          {
            left: 5,
            top: 4,
            width: 14,
            height: 16,
            borderWidth: 2.4,
            borderColor: color,
            borderRadius: 7,
            borderBottomColor: 'transparent',
            transform: [{ rotate: '-32deg' }],
          },
        ]}
      />
      <View
        style={[
          abs.a,
          { left: 4, top: 15, width: 5, height: 5, borderRadius: 2, backgroundColor: color },
        ]}
      />
      <View
        style={[
          abs.a,
          { left: 15, top: 15, width: 5, height: 5, borderRadius: 2, backgroundColor: color },
        ]}
      />
    </Box>
  );
}
