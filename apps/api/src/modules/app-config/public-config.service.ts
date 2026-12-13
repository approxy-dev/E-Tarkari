import { Injectable, Logger } from '@nestjs/common';
import type { AppConfigResponse } from '@etarkari/shared/api-types';
import { DbService } from '../../db/db.service.js';

/**
 * Reads the small slice of `platform_settings` the mobile apps need at startup.
 *
 * Two values, one query:
 *
 *  - `min_app_version` — a force-update gate. An app below it shows "update
 *    required" and cannot continue, which is the only way to retire a client
 *    that talks to an API version being removed.
 *  - `maintenance_mode` — a global switch for a planned outage.
 *
 * Read straight from the table rather than cached. It is one indexed primary-key
 * lookup per app launch, and a maintenance switch that takes effect a minute
 * late because of a cache is worse than the query.
 */
@Injectable()
export class PublicConfigService {
  private readonly logger = new Logger('PublicConfig');

  constructor(private readonly db: DbService) {}

  /**
   * Returns the values, or defaults when a key is absent.
   *
   * A missing row must not break app startup: the defaults say "no minimum" and
   * "not in maintenance", which is the safe interpretation of an empty table.
   */
  async read(): Promise<AppConfigResponse> {
    const rows = await this.db.query<{ key: string; value: unknown }>(
      `SELECT key, value
         FROM platform_settings
        WHERE key IN ('min_app_version', 'maintenance_mode')`,
    );

    const byKey = new Map(rows.map((row) => [row.key, row.value]));

    return {
      minAppVersion: this.readVersions(byKey.get('min_app_version')),
      maintenance: byKey.get('maintenance_mode') === true,
    };
  }

  /**
   * Normalises the version map.
   *
   * `value` is JSONB, so it arrives already parsed. Anything unexpected becomes
   * the default rather than throwing: a malformed settings row is an operator
   * mistake, and it must not be able to keep every installed app from starting.
   */
  private readVersions(value: unknown): AppConfigResponse['minAppVersion'] {
    const fallback = { android: '0.0.0', ios: '0.0.0' };
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      if (value !== undefined) {
        this.logger.warn('min_app_version is not an object; using the default (no minimum)');
      }
      return fallback;
    }
    const record = value as Record<string, unknown>;
    return {
      android: typeof record.android === 'string' ? record.android : fallback.android,
      ios: typeof record.ios === 'string' ? record.ios : fallback.ios,
    };
  }
}
