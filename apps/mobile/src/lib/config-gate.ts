import type { ApiSchema } from '@etarkari/shared/api-types';
import { isBelowMinimum } from './version';

/**
 * The cold-start config gate (T10.01): splash → `GET /app/config` →
 * maintenance / force-update / proceed. The decision is pure so it
 * is unit-tested without a device; the provider owns fetching and
 * the retry state.
 *
 * Offline surfing: a config that could not be fetched no longer
 * dead-ends the app when the phone holds saved data. The last
 * known config is persisted; on a fetch failure the gate proceeds
 * offline (`proceed-offline`) over the saved catalog/cart/orders
 * whenever saved data exists, still honouring a last-known
 * maintenance or force-update verdict. Server actions stay
 * blocked offline and the config is re-read on reconnect, so a
 * maintenance window that started while offline is honoured as
 * soon as the link returns. A last-known config alone is enough
 * to proceed: a returning signed-in user who closed the app
 * before any catalog data was cached still reopens into their
 * saved session offline (screens render their own empty/offline
 * states) instead of dead-ending at the gate. Only a phone with
 * neither saved data nor a last-known config — a first run
 * offline — sees the friendly empty offline screen with retry.
 */

export type AppConfig = ApiSchema<'AppConfig'>;

export type ConfigGateDecision =
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | { kind: 'maintenance'; supportPhone: string }
  | { kind: 'force-update'; supportPhone: string; minVersion: string }
  | { kind: 'proceed'; config: AppConfig }
  /** Offline over saved data; config is the last known one, if any. */
  | { kind: 'proceed-offline'; config: AppConfig | null };

export type ConfigGateInput =
  | { status: 'loading' }
  | {
      status: 'error';
      /** Last config this phone successfully read, if any. */
      cachedConfig?: AppConfig | null;
      /** True when the read cache holds any saved copy to surf. */
      hasSavedData?: boolean;
    }
  | { status: 'loaded'; config: AppConfig };

/** Both proceed kinds enter the app; offline only changes freshness. */
export function gateProceeds(decision: ConfigGateDecision): boolean {
  return decision.kind === 'proceed' || decision.kind === 'proceed-offline';
}

function blockingVerdict(
  config: AppConfig,
  appVersion: string,
  platform: string,
): ConfigGateDecision | null {
  if (config.maintenance || config.maintenanceMode) {
    return { kind: 'maintenance', supportPhone: config.supportPhone };
  }
  const minVersion = platform === 'ios' ? config.minAppVersion.ios : config.minAppVersion.android;
  if (isBelowMinimum(appVersion, minVersion)) {
    return { kind: 'force-update', supportPhone: config.supportPhone, minVersion };
  }
  return null;
}

export function decideConfigGate(
  input: ConfigGateInput,
  appVersion: string,
  platform: string,
): ConfigGateDecision {
  if (input.status === 'loading') return { kind: 'loading' };
  if (input.status === 'error') {
    const cached = input.cachedConfig ?? null;
    if (cached !== null) {
      const blocking = blockingVerdict(cached, appVersion, platform);
      if (blocking !== null) return blocking;
    }
    if (input.hasSavedData === true || cached !== null) {
      return { kind: 'proceed-offline', config: cached };
    }
    return { kind: 'unavailable' };
  }
  return (
    blockingVerdict(input.config, appVersion, platform) ?? { kind: 'proceed', config: input.config }
  );
}

// ---- persisted last-known config -------------------------------------------

export const APP_CONFIG_STORAGE_KEY = 'etarkari.offline.appConfig.v1';

export function serializeCachedAppConfig(config: AppConfig, savedAtMs: number): string {
  return JSON.stringify({ config, savedAtMs });
}

/** Validates a persisted config; anything malformed is no cache. */
export function parseCachedAppConfig(
  raw: string | null | undefined,
): { config: AppConfig; savedAtMs: number } | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const config = parsed.config as Record<string, unknown> | null;
    if (config === null || typeof config !== 'object') return null;
    const minAppVersion = config.minAppVersion as Record<string, unknown> | null;
    if (
      typeof config.maintenance !== 'boolean' ||
      typeof config.maintenanceMode !== 'boolean' ||
      typeof config.supportPhone !== 'string' ||
      !(config.defaultLanguage === 'en' || config.defaultLanguage === 'ne') ||
      typeof config.codEnabled !== 'boolean' ||
      typeof config.emailVerificationEnabled !== 'boolean' ||
      typeof config.smsVerificationEnabled !== 'boolean' ||
      typeof config.whatsappVerificationEnabled !== 'boolean' ||
      typeof config.esewaEnabled !== 'boolean' ||
      typeof config.khaltiEnabled !== 'boolean' ||
      minAppVersion === null ||
      typeof minAppVersion !== 'object' ||
      typeof minAppVersion.android !== 'string' ||
      typeof minAppVersion.ios !== 'string' ||
      typeof parsed.savedAtMs !== 'number'
    ) {
      return null;
    }
    return { config: config as unknown as AppConfig, savedAtMs: parsed.savedAtMs };
  } catch {
    return null;
  }
}
