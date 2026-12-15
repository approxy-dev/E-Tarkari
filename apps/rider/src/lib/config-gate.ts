import type { ApiSchema } from '@etarkari/shared/api-types';
import { isBelowMinimum } from './version';

/**
 * The cold-start config gate (T10.01): splash → `GET /app/config` →
 * maintenance / force-update / proceed. The decision is pure so it
 * is unit-tested without a device; the provider owns fetching and
 * the retry state.
 *
 * Order matters: maintenance wins over force-update (telling a user
 * to update into a maintenance window helps nobody), and a config
 * that could not be fetched is its own state with retry — never a
 * white screen, and never silently proceeding (a maintenance or
 * force-update the app failed to hear about must not be bypassed by
 * being offline; the retry screen is the honest answer).
 */

export type AppConfig = ApiSchema<'AppConfig'>;

export type ConfigGateDecision =
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | { kind: 'maintenance'; supportPhone: string }
  | { kind: 'force-update'; supportPhone: string; minVersion: string }
  | { kind: 'proceed'; config: AppConfig };

export type ConfigGateInput =
  { status: 'loading' } | { status: 'error' } | { status: 'loaded'; config: AppConfig };

export function decideConfigGate(
  input: ConfigGateInput,
  appVersion: string,
  platform: string,
): ConfigGateDecision {
  if (input.status === 'loading') return { kind: 'loading' };
  if (input.status === 'error') return { kind: 'unavailable' };
  const { config } = input;
  if (config.maintenance || config.maintenanceMode) {
    return { kind: 'maintenance', supportPhone: config.supportPhone };
  }
  const minVersion = platform === 'ios' ? config.minAppVersion.ios : config.minAppVersion.android;
  if (isBelowMinimum(appVersion, minVersion)) {
    return { kind: 'force-update', supportPhone: config.supportPhone, minVersion };
  }
  return { kind: 'proceed', config };
}
