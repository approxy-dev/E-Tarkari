import { localizeDigits } from '@etarkari/shared/i18n';
import { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../src/components/text';
import { GuestPrompt } from '../../src/components/guest-prompt';
import { SavedDataNote } from '../../src/components/offline-banner';
import { DangerZone } from '../../src/components/account-ui';
import { Card, CardTitle, OptionRow, TextField } from '../../src/components/checkout-ui';
import { Badge, ErrorState, LoadingState, Notice } from '../../src/components/discovery-ui';
import { PrimaryButton } from '../../src/components/ui';
import {
  judgeProfileForm,
  maskPhone,
  type Profile,
  type ProfileFieldError,
  type ProfileFormValues,
} from '../../src/lib/account';
import { getApiClient } from '../../src/lib/api';
import { useApp } from '../../src/lib/app-provider';
import { renderApiError, type RenderedApiError } from '../../src/lib/errors';
import { readCache } from '../../src/lib/offline';
import { CONTENT_MAX_WIDTH, theme } from '../../src/lib/theme';

/**
 * Profile (T10.05, API T2.15): name, email, preferred language;
 * phone masked and read-only (it is the OTP login identifier —
 * the API cannot change it here, and `GET /me` returning it full
 * is no reason to display it). Only changed fields are PATCHed
 * (`judgeProfileForm`); saving a new language switches the app
 * to it via `applyProfile`. The danger zone below is the API's
 * self-service account deletion. Mobile counterpart of web
 * T8.07's profile page.
 */
export default function ProfileScreen() {
  const { t, locale, sessionStatus } = useApp();
  const [profile, setProfile] = useState<Profile | null>(
    () => readCache.get<Profile>('account-profile')?.data ?? null,
  );
  const [savedAtMs, setSavedAtMs] = useState<number | undefined>(
    () => readCache.get('account-profile')?.storedAtMs,
  );
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const fresh = await getApiClient().operations.getProfile();
      setProfile(fresh);
      setSavedAtMs(undefined);
      readCache.set('account-profile', fresh);
      setError(null);
    } catch (caught) {
      setError(renderApiError(caught, locale));
    }
  }, [locale]);

  useEffect(() => {
    if (sessionStatus === 'signed-in') void load();
  }, [load, sessionStatus]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  };

  if (sessionStatus === 'signed-out') return <GuestPrompt />;
  if (profile === null && error === null) {
    return (
      <View style={styles.screen}>
        <LoadingState />
      </View>
    );
  }
  if (profile === null && error !== null) {
    return (
      <View style={styles.screen}>
        <ErrorState
          title={t('web.account.profile.errorTitle')}
          error={error}
          onRetry={() => void load()}
        />
      </View>
    );
  }
  if (profile === null) return null;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.body}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void refresh()}
          tintColor={theme.primary}
        />
      }
    >
      <Text style={styles.title} accessibilityRole="header">
        {t('web.account.profile.title')}
      </Text>
      <Text style={styles.subtitle}>{t('web.account.profile.description')}</Text>
      {savedAtMs !== undefined ? <SavedDataNote savedAtMs={savedAtMs} /> : null}
      <ProfileForm key={profile.id} profile={profile} onSaved={(updated) => setProfile(updated)} />
      <DangerZone />
    </ScrollView>
  );
}

function ProfileForm({
  profile: initialProfile,
  onSaved,
}: {
  profile: Profile;
  onSaved: (profile: Profile) => void;
}) {
  const { t, locale, applyProfile } = useApp();
  const [profile, setProfile] = useState<Profile>(initialProfile);
  const [values, setValues] = useState<ProfileFormValues>({
    fullName: profile.fullName,
    email: profile.email ?? '',
    preferredLanguage: profile.preferredLanguage,
  });
  const [fieldErrors, setFieldErrors] = useState<ProfileFieldError[]>([]);
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (saving) return;
    const judgement = judgeProfileForm(values, profile);
    setFieldErrors(judgement.errors);
    setNotice(null);
    if (judgement.errors.length > 0) return;
    if (judgement.unchanged || judgement.body === null) {
      setNotice({ message: t('web.account.profile.noChanges'), isError: false });
      return;
    }
    setSaving(true);
    try {
      const updated = await getApiClient().operations.updateProfile({ body: judgement.body });
      setProfile(updated);
      onSaved(updated);
      // Switches the app language when the preference changed.
      applyProfile(updated);
      setValues({
        fullName: updated.fullName,
        email: updated.email ?? '',
        preferredLanguage: updated.preferredLanguage,
      });
      setNotice({ message: t('web.account.profile.saved'), isError: false });
    } catch (caught) {
      // EMAIL_TAKEN and friends render localised from errors.<CODE>.
      setNotice({ message: renderApiError(caught, locale).message, isError: true });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardTitle title={t('web.account.profile.title')} />
      <TextField
        label={`${t('web.account.profile.fullName')} (${t('common.required')})`}
        value={values.fullName}
        onChangeText={(fullName) => setValues((current) => ({ ...current, fullName }))}
        error={fieldErrors.includes('fullName') ? t('web.account.profile.nameInvalid') : undefined}
        maxLength={100}
      />
      <TextField
        label={`${t('web.account.profile.email')} (${t('common.optional')})`}
        value={values.email}
        onChangeText={(email) => setValues((current) => ({ ...current, email }))}
        placeholder={t('web.account.profile.emailPlaceholder')}
        error={fieldErrors.includes('email') ? t('web.account.profile.emailInvalid') : undefined}
        keyboardType="email-address"
        autoCapitalize="none"
        maxLength={254}
      />
      <Text style={styles.hint}>{t('web.account.profile.emailHint')}</Text>

      <View style={styles.phoneBlock}>
        <View style={styles.phoneTitleRow}>
          <Text style={styles.fieldLabel}>{t('web.account.profile.phone')}</Text>
          {profile.phoneVerified ? (
            <Badge label={t('web.account.profile.phoneVerified')} tone="green" />
          ) : null}
        </View>
        <Text
          style={styles.phoneValue}
          accessibilityLabel={`${t('web.account.profile.phone')}: ${localizeDigits(
            maskPhone(profile.phone),
            locale === 'ne',
          )}`}
        >
          {localizeDigits(maskPhone(profile.phone), locale === 'ne')}
        </Text>
        <Text style={styles.hint}>{t('web.account.profile.phoneHint')}</Text>
      </View>

      <Text style={styles.fieldLabel}>{t('web.account.profile.language')}</Text>
      {(['en', 'ne'] as const).map((option) => (
        <OptionRow
          key={option}
          label={t(`web.languageNames.${option}`)}
          selected={values.preferredLanguage === option}
          onPress={() => setValues((current) => ({ ...current, preferredLanguage: option }))}
        />
      ))}

      <Notice notice={notice} />
      <PrimaryButton
        label={saving ? t('web.account.profile.saving') : t('web.account.profile.save')}
        onPress={() => void submit()}
        busy={saving}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  body: {
    padding: 20,
    gap: 14,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  title: { fontSize: 26, fontWeight: '700', color: theme.ink },
  subtitle: { fontSize: 16, lineHeight: 23, color: theme.muted },
  fieldLabel: { fontSize: 15, fontWeight: '600', color: theme.ink },
  hint: { fontSize: 14, lineHeight: 20, color: theme.muted },
  phoneBlock: { gap: 4 },
  phoneTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  phoneValue: { fontSize: 17, color: theme.muted },
});
