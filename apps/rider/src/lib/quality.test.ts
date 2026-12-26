import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findHardcodedStrings } from '../../scripts/check-hardcoded-strings.mjs';
import { reportRequestOutcome, subscribeRequestOutcomes } from './connectivity-bus';
import { theme, TOUCH_TARGET } from './theme';

/**
 * T10.10 mobile quality: the logic gaps the feature tasks left
 * (connectivity bus, theme contrast) plus build-config invariants
 * that keep eas.json / app.json honest — plugins only for installed
 * packages, minimal permissions, matching ids, and no invented
 * credentials, accounts or API URLs in the preview/production
 * profiles. Component tests need a renderer
 * (@testing-library/react-native + jest-expo) that is not installed
 * and cannot be installed here (phase10-notes §10); the pure-logic
 * suites are the coverage this phase can honestly claim.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, '..', '..');

function readJson<T>(relative: string): T {
  return JSON.parse(readFileSync(path.join(mobileRoot, relative), 'utf8')) as T;
}

interface AppJson {
  expo: {
    name: string;
    slug: string;
    version: string;
    scheme: string;
    icon: string;
    splash: { image: string; backgroundColor: string };
    ios: {
      bundleIdentifier: string;
      buildNumber: string;
      supportsTablet: boolean;
      infoPlist: Record<string, string>;
    };
    android: {
      package: string;
      versionCode: number;
      permissions: string[];
      adaptiveIcon: { foregroundImage: string };
    };
    plugins: Array<string | [string, unknown]>;
    extra?: Record<string, unknown>;
  };
}

interface EasJson {
  cli: { version: string; appVersionSource: string };
  build: Record<
    string,
    {
      distribution?: string;
      developmentClient?: boolean;
      channel?: string;
      environment?: string;
      env?: Record<string, string>;
      android?: { buildType?: string };
      ios?: { simulator?: boolean };
    }
  >;
  submit: Record<string, { android?: Record<string, string>; ios?: Record<string, string> }>;
}

interface PackageJson {
  dependencies: Record<string, string>;
}

describe('connectivity bus', () => {
  it('delivers outcomes to subscribers until they unsubscribe', () => {
    const seen: string[] = [];
    const unsubscribe = subscribeRequestOutcomes((outcome) => seen.push(outcome));
    reportRequestOutcome('answered');
    reportRequestOutcome('network-failure');
    unsubscribe();
    reportRequestOutcome('answered');
    expect(seen).toEqual(['answered', 'network-failure']);
  });

  it('supports independent subscribers and double-unsubscribe', () => {
    const a: string[] = [];
    const b: string[] = [];
    const offA = subscribeRequestOutcomes((outcome) => a.push(outcome));
    const offB = subscribeRequestOutcomes((outcome) => b.push(outcome));
    reportRequestOutcome('network-failure');
    offA();
    offA();
    reportRequestOutcome('answered');
    offB();
    expect(a).toEqual(['network-failure']);
    expect(b).toEqual(['network-failure', 'answered']);
  });
});

function relativeLuminance(hex: string): number {
  const channels = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255);
  const linear = channels.map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
}

function contrastRatio(foreground: string, background: string): number {
  const [lighter, darker] = [relativeLuminance(foreground), relativeLuminance(background)].sort(
    (x, y) => y - x,
  );
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
}

describe('theme accessibility', () => {
  it('keeps every text colour at WCAG AA contrast on cream and white', () => {
    // fresh/lime/orange are decorative-only by brand rule (theme.ts):
    // lime is never text, orange is offers/prices accents and stars.
    for (const foreground of [theme.ink, theme.muted, theme.primary, theme.deep, theme.danger]) {
      expect(contrastRatio(foreground, theme.cream)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(foreground, theme.card)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrastRatio(theme.onPrimary, theme.primary)).toBeGreaterThanOrEqual(4.5);
    // Orange badges: dark-orange text on the pale wash, never white
    // on harvest orange (~3.1:1).
    expect(contrastRatio(theme.orangeText, theme.orangeSoft)).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps the minimum touch target at 48dp', () => {
    expect(TOUCH_TARGET).toBeGreaterThanOrEqual(48);
  });
});

describe('build config invariants (app.json / eas.json)', () => {
  const app = readJson<AppJson>('app.json').expo;
  const eas = readJson<EasJson>('eas.json');
  const pkg = readJson<PackageJson>('package.json');

  it('uses one matching id for Android package and iOS bundle', () => {
    expect(app.android.package).toBe('np.etarkari.rider');
    expect(app.ios.bundleIdentifier).toBe(app.android.package);
    expect(app.scheme).toBe('etarkari-rider');
    expect(app.name).toBe('E-Rider');
    expect(app.slug).toBe('etarkari-rider');
  });

  it('carries a semver version with integer native build numbers', () => {
    expect(app.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(Number.isInteger(app.android.versionCode)).toBe(true);
    expect(app.android.versionCode).toBeGreaterThanOrEqual(1);
    expect(app.ios.buildNumber).toMatch(/^\d+$/);
  });

  it('declares only foreground-location Android permissions', () => {
    // Notifications/camera/photos arrive with their config plugins
    // when those packages land (phase10-notes §2/§4); nothing broader
    // (background location, storage, microphone) is declared.
    expect([...app.android.permissions].sort()).toEqual([
      'ACCESS_COARSE_LOCATION',
      'ACCESS_FINE_LOCATION',
    ]);
  });

  it('explains every iOS usage string it declares', () => {
    for (const key of [
      'NSLocationWhenInUseUsageDescription',
      'NSCameraUsageDescription',
      'NSPhotoLibraryUsageDescription',
    ]) {
      expect(app.ios.infoPlist[key]?.length ?? 0).toBeGreaterThan(20);
    }
    expect(app.ios.infoPlist.NSLocationAlwaysAndWhenInUseUsageDescription).toBeUndefined();
  });

  it('lists config plugins only for installed packages', () => {
    // A plugin entry for an absent package breaks `expo config`;
    // guarded/absent packages are recorded in phase10-notes instead.
    for (const plugin of app.plugins) {
      const name = Array.isArray(plugin) ? plugin[0] : plugin;
      expect(pkg.dependencies[name], `plugin ${name} must be installed`).toBeDefined();
    }
  });

  it('wires icon, splash and adaptive icon assets', () => {
    expect(app.icon).toBe('./assets/icon.png');
    expect(app.splash.image).toBe('./assets/splash-icon.png');
    expect(app.splash.backgroundColor).toBe('#0C3320');
    expect(app.android.adaptiveIcon.foregroundImage).toBe('./assets/adaptive-icon.png');
    // Native splash plugin carries the same real asset + brand
    // background (light and dark), handing over to BrandSplash.
    const splashPlugin = app.plugins.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === 'expo-splash-screen',
    ) as [string, Record<string, unknown>] | undefined;
    expect(splashPlugin).toBeDefined();
    expect(splashPlugin?.[1]).toMatchObject({
      image: './assets/splash-icon.png',
      resizeMode: 'contain',
      backgroundColor: '#0C3320',
      dark: { image: './assets/splash-icon.png', backgroundColor: '#0C3320' },
    });
  });

  it('defines development/preview/production EAS profiles', () => {
    expect(eas.build.development?.developmentClient).toBe(true);
    expect(eas.build.development?.android?.buildType).toBe('apk');
    // Pilot: installable internal APK; store: AAB.
    expect(eas.build.preview?.distribution).toBe('internal');
    expect(eas.build.preview?.android?.buildType).toBe('apk');
    expect(eas.build.production?.distribution).toBe('store');
    expect(eas.build.production?.android?.buildType).toBe('app-bundle');
    // iOS config present in every profile (not launch-blocking).
    for (const profile of ['development', 'preview', 'production']) {
      expect(eas.build[profile]?.ios, `${profile} ios`).toBeDefined();
      expect(eas.build[profile]?.channel).toBe(profile);
      expect(eas.build[profile]?.environment).toBe(profile);
    }
  });

  it('invents no API URL, account or credential for preview/production', () => {
    // EXPO_PUBLIC_API_URL for preview/production comes from the EAS
    // environment of the same name (owner action, phase10-notes §10);
    // only the development profile pins the local dev origin.
    expect(eas.build.development?.env?.EXPO_PUBLIC_API_URL).toBe('http://localhost:4000');
    expect(eas.build.preview?.env?.EXPO_PUBLIC_API_URL).toBeUndefined();
    expect(eas.build.production?.env?.EXPO_PUBLIC_API_URL).toBeUndefined();
    const serialized = JSON.stringify(eas) + JSON.stringify(app);
    expect(serialized).not.toMatch(/appleId|ascAppId|appleTeamId|serviceAccountKeyPath|projectId/);
  });
});

describe('hardcoded-string gate', () => {
  it('catches JSX text and literal accessibility props', () => {
    expect(findHardcodedStrings('<Text>Hello world</Text>', 'x.tsx')).toHaveLength(1);
    expect(findHardcodedStrings('<Pressable accessibilityLabel="Save" />', 'x.tsx')).toHaveLength(
      1,
    );
    expect(findHardcodedStrings('<TextInput placeholder="Search" />', 'x.tsx')).toHaveLength(1);
  });

  it('passes translated copy and generic type annotations', () => {
    expect(findHardcodedStrings("<Text>{t('mobile.title')}</Text>", 'x.tsx')).toHaveLength(0);
    expect(
      findHardcodedStrings(
        "function f(t: ReturnType<typeof useApp>['t'], key: NonNullable<Errors[Field]>) {}",
        'x.tsx',
      ),
    ).toHaveLength(0);
  });
});
