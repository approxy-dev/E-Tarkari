import { Component, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from './text';
import { dictionaries } from '@etarkari/shared/i18n';
import { CONTENT_MAX_WIDTH, theme } from '../lib/theme';
import { reportClientError } from '../lib/error-reporting';
import { PrimaryButton } from './ui';

/**
 * Last-resort error boundary (T10.01): a render crash shows a
 * bilingual recovery screen with retry instead of a white screen.
 * It sits outside the app provider, so it reads both dictionaries
 * directly (no locale state to trust in a crash) and never renders
 * the raw error — exception text can carry anything.
 */
interface State {
  crashed: boolean;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { crashed: false };

  static getDerivedStateFromError(): State {
    return { crashed: true };
  }

  componentDidCatch(error: Error): void {
    // DSN-gated (T11.07); a no-op until EXPO_PUBLIC_SENTRY_DSN is set.
    reportClientError(error, 'mobile-error-boundary');
  }

  render() {
    if (!this.state.crashed) return this.props.children;
    const en = dictionaries.en.mobile;
    const ne = dictionaries.ne.mobile;
    return (
      <View style={styles.screen}>
        <View style={styles.column}>
          <Text style={styles.title} accessibilityRole="header">
            {ne.errorTitle}
          </Text>
          <Text style={styles.message}>{ne.errorBody}</Text>
          <Text style={styles.titleSecondary}>{en.errorTitle}</Text>
          <Text style={styles.message}>{en.errorBody}</Text>
          <PrimaryButton
            label={`${dictionaries.ne.common.retry} / ${dictionaries.en.common.retry}`}
            onPress={() => this.setState({ crashed: false })}
          />
        </View>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream, padding: 24, justifyContent: 'center' },
  column: { width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center', gap: 14 },
  title: { fontSize: 26, fontWeight: '700', color: theme.ink },
  titleSecondary: { fontSize: 20, fontWeight: '600', color: theme.ink, marginTop: 8 },
  message: { fontSize: 17, lineHeight: 25, color: theme.muted },
});
