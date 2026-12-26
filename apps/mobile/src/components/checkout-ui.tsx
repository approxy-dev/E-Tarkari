import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type KeyboardTypeOptions } from 'react-native';
import { Text, TextInput } from './text';
import { useApp } from '../lib/app-provider';
import {
  addressSummary,
  cartLineStep,
  cartLineWarning,
  quoteSummaryRows,
  type Address,
  type AddressFormValues,
  type CartLine,
  type CheckoutQuote,
} from '../lib/checkout';
import { formatCardMoney, formatQuantityLabel, localizedName } from '../lib/discovery';
import { CITY_PRESETS } from '../lib/location';
import { cardShadow, theme, TOUCH_TARGET } from '../lib/theme';
import { Badge, Chip, RemoteImage } from './discovery-ui';
import { CheckIcon } from './icons';
import { PrimaryButton, SecondaryButton } from './ui';

/**
 * Cart/checkout building blocks (T10.04): labelled text fields,
 * radio-style option rows, the cart line with its stepper and
 * server warnings, address cards + the address form (pin from the
 * chosen location, a city preset, or typed coordinates), and the
 * server-quote summary. Brand palette, ≥48dp targets, a11y
 * labels/roles/state on every control; money is decimal strings
 * formatted by the shared formatter, totals always the server's.
 */

export function Card({ children }: { children: ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

export function CardTitle({ title }: { title: string }) {
  return (
    <Text style={styles.cardTitle} accessibilityRole="header">
      {title}
    </Text>
  );
}

export function TextField({
  label,
  value,
  onChangeText,
  placeholder,
  error,
  keyboardType,
  autoCapitalize,
  multiline,
  maxLength,
  disabled,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  error?: string;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  multiline?: boolean;
  maxLength?: number;
  /** Read-only rendering (e.g. the disabled wallet top-up, T10.05). */
  disabled?: boolean;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.muted}
        accessibilityLabel={label}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize ?? 'sentences'}
        autoCorrect={false}
        multiline={multiline}
        maxLength={maxLength}
        editable={disabled !== true}
        accessibilityState={{ disabled: disabled === true }}
        style={[
          styles.input,
          multiline === true && styles.inputMultiline,
          disabled === true && styles.inputDisabled,
        ]}
      />
      {error !== undefined ? (
        <Text style={styles.fieldError} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/** Radio-style option row (address, payment, reason, resolution). */
export function OptionRow({
  label,
  detail,
  selected,
  disabled,
  onPress,
  badge,
  meta,
}: {
  label: string;
  detail?: string;
  selected: boolean;
  disabled?: boolean;
  onPress: () => void;
  badge?: string;
  /** Sheet right-hand note (e.g. payment availability). */
  meta?: string;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={detail === undefined ? label : `${label}. ${detail}`}
      accessibilityState={{ selected, disabled: disabled === true }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.option,
        selected && styles.optionSelected,
        disabled === true && styles.optionDisabled,
        pressed && disabled !== true && styles.optionPressed,
      ]}
    >
      <View style={[styles.checkbox, selected && styles.checkboxChecked]}>
        {selected ? <CheckIcon color={theme.onPrimary} size={14} /> : null}
      </View>
      <View style={styles.optionBody}>
        <View style={styles.optionTitleRow}>
          <Text style={styles.optionLabel}>{label}</Text>
          {badge !== undefined ? <Badge label={badge} tone="green" /> : null}
        </View>
        {detail !== undefined ? <Text style={styles.optionDetail}>{detail}</Text> : null}
      </View>
      {meta !== undefined ? <Text style={styles.optionMeta}>{meta}</Text> : null}
    </Pressable>
  );
}

/** Checkbox-style row (return item selection). */
export function CheckRow({
  label,
  detail,
  checked,
  disabled,
  onPress,
}: {
  label: string;
  detail?: string;
  checked: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={detail === undefined ? label : `${label}. ${detail}`}
      accessibilityState={{ checked, disabled: disabled === true }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.option,
        checked && styles.optionSelected,
        disabled === true && styles.optionDisabled,
        pressed && disabled !== true && styles.optionPressed,
      ]}
    >
      <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
        {checked ? <CheckIcon color={theme.onPrimary} size={14} /> : null}
      </View>
      <View style={styles.optionBody}>
        <Text style={styles.optionLabel}>{label}</Text>
        {detail !== undefined ? <Text style={styles.optionDetail}>{detail}</Text> : null}
      </View>
    </Pressable>
  );
}

export function MoneyRow({
  label,
  value,
  emphasis,
}: {
  label: string;
  value: string;
  emphasis?: boolean;
}) {
  return (
    <View style={styles.moneyRow}>
      <Text style={[styles.moneyLabel, emphasis === true && styles.moneyEmphasis]}>{label}</Text>
      <Text style={[styles.moneyValue, emphasis === true && styles.moneyEmphasis]}>{value}</Text>
    </View>
  );
}

/** Server-quote summary rows (checkout.ts decides which rows exist). */
export function QuoteSummary({ quote }: { quote: CheckoutQuote }) {
  const { t, locale } = useApp();
  return (
    <View style={styles.moneyBlock}>
      {quoteSummaryRows(quote, locale, t).map((row) => (
        <View key={row.key} style={styles.moneyRowWrap}>
          {row.emphasis ? <View style={styles.moneyDivider} /> : null}
          <MoneyRow label={row.label} value={row.value} emphasis={row.emphasis} />
        </View>
      ))}
    </View>
  );
}

/**
 * One cart line: image, names, unit price (MRP struck through in
 * words), quantity stepper on the min/max/step grid, server line
 * total, remove, and the server's stock/price warnings. Stepper
 * targets come from `cartLineStep` — a disabled direction means
 * no PATCH-acceptable target exists that way (removal is the way
 * out when stock fell below the minimum, and the warning says so).
 */
export function CartLineRow({
  line,
  busy,
  onStep,
  onRemove,
  storeName,
  last = false,
}: {
  line: CartLine;
  busy: boolean;
  onStep: (quantity: string) => void;
  onRemove: () => void;
  /** Sheet meta line: "{store} • per {unit}". */
  storeName?: string;
  /** Last line in the shared card drops its divider. */
  last?: boolean;
}) {
  const { t, locale } = useApp();
  const name = localizedName(line.productNameEn, line.productNameNe, locale);
  const variantName = localizedName(line.variantNameEn, line.variantNameNe, locale);
  const step = cartLineStep(line);
  const warning = cartLineWarning(line);
  const quantityLabel = formatQuantityLabel(line.quantity, line.unit, locale, t);

  return (
    <View style={[styles.lineCard, last && styles.lineCardLast]}>
      <View style={styles.lineMain}>
        <RemoteImage url={line.imageUrl} fallbackText={name} style={styles.lineImage} />
        <View style={styles.lineBody}>
          <View style={styles.lineTitleRow}>
            <Text style={styles.lineName} numberOfLines={1}>
              {name}
            </Text>
            <Text style={styles.lineTotal}>{formatCardMoney(line.lineTotal, locale)}</Text>
          </View>
          <Text style={styles.lineDetail} numberOfLines={1}>
            {storeName !== undefined ? `${storeName} · ` : ''}
            {t('web.catalog.perUnit', { unit: t(`units.${line.unit}`) })}
            {variantName !== '' ? ` · ${variantName}` : ''}
          </Text>
          <Text style={styles.lineDetail}>
            {formatCardMoney(line.currentUnitPrice, locale)}{' '}
            {t('web.catalog.perUnit', { unit: t(`units.${line.unit}`) })}
            {line.currentMrp !== null
              ? ` · ${t('web.catalog.mrpLabel', { price: formatCardMoney(line.currentMrp, locale) })}`
              : ''}
          </Text>
        </View>
      </View>

      {warning === 'unavailable' ? (
        <Text style={styles.warning} accessibilityRole="alert">
          {t('web.cart.unavailableLine')}
        </Text>
      ) : warning === 'stock-insufficient' ? (
        <Text style={styles.warning} accessibilityRole="alert">
          {t('web.cart.stockInsufficient', {
            quantity: formatQuantityLabel(line.availableUnits, line.unit, locale, t),
          })}
        </Text>
      ) : warning === 'price-changed' ? (
        <Text style={styles.warning} accessibilityRole="alert">
          {t('web.cart.priceChangedLine', {
            name,
            was: formatCardMoney(line.unitPriceAtAdd, locale),
            now: formatCardMoney(line.currentUnitPrice, locale),
          })}
        </Text>
      ) : null}

      <View style={styles.lineActions}>
        <View style={styles.stepper} accessibilityLabel={t('web.catalog.quantityLabel', { name })}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('web.catalog.decreaseQty', { name })}
            accessibilityState={{ disabled: busy || step.decreaseTo === null }}
            disabled={busy || step.decreaseTo === null}
            onPress={() => {
              if (step.decreaseTo !== null) onStep(step.decreaseTo);
            }}
            style={[styles.stepButton, (busy || step.decreaseTo === null) && styles.stepDisabled]}
          >
            <Text style={styles.stepText}>−</Text>
          </Pressable>
          <Text style={styles.stepQuantity} accessibilityLiveRegion="polite">
            {quantityLabel}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('web.catalog.increaseQty', { name })}
            accessibilityState={{ disabled: busy || step.increaseTo === null }}
            disabled={busy || step.increaseTo === null}
            onPress={() => {
              if (step.increaseTo !== null) onStep(step.increaseTo);
            }}
            style={[styles.stepButton, (busy || step.increaseTo === null) && styles.stepDisabled]}
          >
            <Text style={styles.stepText}>+</Text>
          </Pressable>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('web.cart.removeItem', { name })}
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={onRemove}
          style={styles.removeButton}
        >
          <Text style={styles.removeText}>{t('common.delete')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** Saved-address picker row with an edit affordance. */
export function AddressOption({
  address,
  selected,
  onSelect,
  onEdit,
}: {
  address: Address;
  selected: boolean;
  onSelect: () => void;
  onEdit: () => void;
}) {
  const { t } = useApp();
  const label = address.label ?? t('web.account.addresses.unnamed');
  const detail = [
    addressSummary(address),
    address.recipientName,
    address.recipientPhone,
    address.landmark,
  ]
    .filter((part): part is string => part !== null && part.trim() !== '')
    .join(' · ');
  return (
    <View style={styles.addressBlock}>
      <OptionRow
        label={label}
        detail={detail}
        selected={selected}
        onPress={onSelect}
        badge={address.isDefault ? t('web.checkout.defaultAddress') : undefined}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('web.account.addresses.editNamed', { name: label })}
        onPress={onEdit}
        style={styles.addressEdit}
      >
        <Text style={styles.addressEditText}>{t('common.edit')}</Text>
      </Pressable>
    </View>
  );
}

/**
 * Address create/edit form (minimal for checkout; the full
 * address book is T10.05). The pin is required by the API: set it
 * from the chosen delivery location, a city preset, or typed
 * coordinates — never invented. Validation lives in
 * `judgeAddressForm`; this renders its field errors.
 */
export function AddressForm({
  values,
  onChange,
  errors,
  deliveryPin,
  saving,
  saveLabel,
  onSave,
  onCancel,
}: {
  values: AddressFormValues;
  onChange: (values: AddressFormValues) => void;
  errors: Readonly<Record<string, string>>;
  /** The chosen discovery pin, when set, as a one-tap pin source. */
  deliveryPin: { latitude: number; longitude: number } | null;
  saving: boolean;
  saveLabel: string;
  onSave: () => void;
  onCancel: () => void;
}) {
  const { t } = useApp();
  const [showOptional, setShowOptional] = useState(
    values.recipientName !== '' ||
      values.landmark !== '' ||
      values.municipality !== '' ||
      values.district !== '' ||
      values.tole !== '' ||
      values.wardNo !== '',
  );
  const set = (patch: Partial<AddressFormValues>) => onChange({ ...values, ...patch });
  const pinSet = values.latitude.trim() !== '' && values.longitude.trim() !== '';

  return (
    <View style={styles.form}>
      <TextField
        label={t('web.checkout.label')}
        value={values.label}
        onChangeText={(label) => set({ label })}
        placeholder={t('web.checkout.labelPlaceholder')}
      />
      <TextField
        label={t('web.checkout.addressText')}
        value={values.addressText}
        onChangeText={(addressText) => set({ addressText })}
        placeholder={t('web.checkout.addressTextPlaceholder')}
        error={errors.addressText}
        multiline
      />
      <TextField
        label={t('web.checkout.recipientName')}
        value={values.recipientName}
        onChangeText={(recipientName) => set({ recipientName })}
        placeholder={t('web.checkout.recipientNamePlaceholder')}
      />
      <TextField
        label={t('web.checkout.recipientPhone')}
        value={values.recipientPhone}
        onChangeText={(recipientPhone) => set({ recipientPhone })}
        placeholder={t('auth.phonePlaceholder')}
        error={errors.recipientPhone}
        keyboardType="phone-pad"
        autoCapitalize="none"
      />

      <Text style={styles.fieldLabel}>{t('web.checkout.pinTitle')}</Text>
      <Text style={styles.hint}>{t('web.checkout.pinHint')}</Text>
      {deliveryPin !== null ? (
        <SecondaryButton
          label={t('mobile.useDeliveryPin')}
          onPress={() =>
            set({
              latitude: String(deliveryPin.latitude),
              longitude: String(deliveryPin.longitude),
            })
          }
        />
      ) : null}
      <Text style={styles.hint}>{t('mobile.cityPresets')}</Text>
      <View style={styles.chipRow}>
        {CITY_PRESETS.map((preset) => (
          <Chip
            key={preset.id}
            label={t(`console.store.cities.${preset.id}`)}
            selected={
              values.latitude === String(preset.latitude) &&
              values.longitude === String(preset.longitude)
            }
            onPress={() =>
              set({ latitude: String(preset.latitude), longitude: String(preset.longitude) })
            }
          />
        ))}
      </View>
      <View style={styles.pinRow}>
        <View style={styles.pinField}>
          <TextField
            label={t('web.location.latitude')}
            value={values.latitude}
            onChangeText={(latitude) => set({ latitude })}
            placeholder={t('web.location.latitudePlaceholder')}
            keyboardType="decimal-pad"
            autoCapitalize="none"
          />
        </View>
        <View style={styles.pinField}>
          <TextField
            label={t('web.location.longitude')}
            value={values.longitude}
            onChangeText={(longitude) => set({ longitude })}
            placeholder={t('web.location.longitudePlaceholder')}
            keyboardType="decimal-pad"
            autoCapitalize="none"
          />
        </View>
      </View>
      <Text style={styles.hint}>{t('mobile.coordinatesHint')}</Text>
      {pinSet ? (
        <Text style={styles.hint}>
          {t('web.checkout.pinSet', { lat: values.latitude, lng: values.longitude })}
        </Text>
      ) : null}
      {errors.pin !== undefined ? (
        <Text style={styles.fieldError} accessibilityRole="alert">
          {errors.pin}
        </Text>
      ) : null}

      {showOptional ? (
        <>
          <TextField
            label={t('web.checkout.landmark')}
            value={values.landmark}
            onChangeText={(landmark) => set({ landmark })}
            placeholder={t('web.checkout.landmarkPlaceholder')}
          />
          <TextField
            label={t('web.checkout.tole')}
            value={values.tole}
            onChangeText={(tole) => set({ tole })}
          />
          <TextField
            label={t('web.checkout.municipality')}
            value={values.municipality}
            onChangeText={(municipality) => set({ municipality })}
          />
          <TextField
            label={t('web.checkout.district')}
            value={values.district}
            onChangeText={(district) => set({ district })}
          />
          <TextField
            label={t('web.checkout.wardNo')}
            value={values.wardNo}
            onChangeText={(wardNo) => set({ wardNo })}
            error={errors.wardNo}
            keyboardType="number-pad"
            autoCapitalize="none"
          />
        </>
      ) : (
        <SecondaryButton label={t('common.optional')} onPress={() => setShowOptional(true)} />
      )}

      <CheckRow
        label={t('web.checkout.makeDefault')}
        checked={values.isDefault}
        onPress={() => set({ isDefault: !values.isDefault })}
      />
      <PrimaryButton
        label={saving ? t('web.checkout.savingAddress') : saveLabel}
        onPress={onSave}
        busy={saving}
      />
      <SecondaryButton label={t('common.cancel')} onPress={onCancel} disabled={saving} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.card,
    borderColor: theme.hairline,
    borderWidth: 1,
    borderRadius: 18,
    padding: 17,
    gap: 10,
    ...cardShadow,
  },
  cardTitle: { fontSize: 18, fontWeight: '800', color: theme.ink },
  field: { gap: 6 },
  fieldLabel: { fontSize: 15, fontWeight: '600', color: theme.ink },
  fieldError: { fontSize: 14, lineHeight: 20, color: theme.danger },
  hint: { fontSize: 14, lineHeight: 20, color: theme.muted },
  input: {
    minHeight: 54,
    borderRadius: 13,
    borderWidth: 1.5,
    borderColor: theme.border,
    backgroundColor: theme.card,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    color: theme.ink,
  },
  inputMultiline: { minHeight: 72, textAlignVertical: 'top' },
  inputDisabled: { opacity: 0.55, backgroundColor: theme.cream },
  form: { gap: 12 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pinRow: { flexDirection: 'row', gap: 12 },
  pinField: { flex: 1 },
  option: {
    minHeight: TOUCH_TARGET,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: theme.hairline,
    backgroundColor: theme.card,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  optionSelected: { borderColor: theme.primary, backgroundColor: theme.soft },
  optionDisabled: { opacity: 0.55 },
  optionPressed: { backgroundColor: theme.page },
  optionBody: { flex: 1, gap: 2 },
  optionTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  optionLabel: { fontSize: 16, fontWeight: '700', color: theme.ink },
  optionDetail: { fontSize: 14, lineHeight: 20, color: theme.muted },
  optionMeta: { fontSize: 13.5, color: theme.muted, textAlign: 'right', flexShrink: 1 },
  radio: {
    width: 24,
    height: 24,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: theme.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioSelected: { borderColor: theme.primary },
  radioDot: { width: 12, height: 12, borderRadius: 999, backgroundColor: theme.primary },
  checkbox: {
    marginTop: 2,
    width: 23,
    height: 23,
    borderRadius: 5,
    borderWidth: 1.8,
    borderColor: '#B9BDB4',
    backgroundColor: theme.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: { borderColor: theme.deep, backgroundColor: theme.deep },
  moneyBlock: { gap: 9 },
  moneyRowWrap: { gap: 9 },
  moneyDivider: { height: 1, backgroundColor: theme.hairline, marginVertical: 2 },
  moneyRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 16 },
  moneyLabel: { fontSize: 15, color: theme.ink, flexShrink: 1 },
  moneyValue: {
    fontSize: 15,
    fontWeight: '600',
    color: theme.ink,
    flexShrink: 1,
    textAlign: 'right',
  },
  moneyEmphasis: {
    fontSize: 17,
    fontWeight: '800',
    color: theme.deep,
    flexShrink: 1,
    textAlign: 'right',
  },
  lineCard: {
    paddingVertical: 15,
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: theme.hairline,
  },
  lineCardLast: { borderBottomWidth: 0, paddingBottom: 4 },
  lineMain: { flexDirection: 'row', gap: 13 },
  lineImage: { width: 72, height: 72, borderRadius: 10 },
  lineBody: { flex: 1, gap: 2 },
  lineTitleRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  lineName: { flex: 1, fontSize: 16, fontWeight: '700', color: theme.ink },
  lineDetail: { fontSize: 13.5, lineHeight: 19, color: theme.muted },
  lineTotal: { fontSize: 16, fontWeight: '800', color: theme.ink },
  warning: { fontSize: 14, lineHeight: 20, color: theme.danger },
  lineActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginLeft: 85,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: theme.border,
    borderRadius: 9,
    backgroundColor: theme.card,
    overflow: 'hidden',
  },
  stepButton: {
    width: 40,
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepDisabled: { opacity: 0.35 },
  stepText: { fontSize: 20, fontWeight: '600', color: theme.primary },
  stepQuantity: {
    fontSize: 15,
    fontWeight: '700',
    color: theme.ink,
    minWidth: 34,
    textAlign: 'center',
  },
  removeButton: {
    minHeight: TOUCH_TARGET,
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  removeText: { fontSize: 14.5, fontWeight: '600', color: theme.muted },
  addressBlock: { gap: 0 },
  addressEdit: {
    minHeight: 40,
    justifyContent: 'center',
    alignSelf: 'flex-start',
    paddingLeft: 35,
  },
  addressEditText: { fontSize: 14, fontWeight: '700', color: theme.freshText },
});
