import { Injectable, Logger } from '@nestjs/common';
import type { AppConfigResponse } from '@etarkari/shared/api-types';
import { AppConfig } from '../../config/config.module.js';
import { DbService } from '../../db/db.service.js';

/**
 * Reads the small slice of `platform_settings` the clients need at
 * startup. Five keys, named in the query — this list is the public
 * allowlist, and adding a key here is a decision that any
 * anonymous caller may read it (T7.02 added the last three):
 *
 *  - `min_app_version` — a force-update gate. An app below it shows
 *    "update required" and cannot continue, which is the only way
 *    to retire a client that talks to an API version being removed.
 *  - `maintenance_mode` — the maintenance switch, published as
 *    both `maintenance` (the original name) and `maintenanceMode`.
 *  - `support_phone` — the published support line (`''` = none).
 *  - `default_language` — first-launch language for new users.
 *  - `cod_enabled` — so checkout can hide COD before placement
 *    refuses it.
 *
 * `esewaEnabled`/`khaltiEnabled` (T11.05) come from env config,
 * not the table: whether merchant credentials are configured is
 * a deployment fact, and clients offer online checkout only
 * when the matching flag is true. The verification-channel flags
 * are the same kind of fact: which identifier (email / WhatsApp
 * phone / SMS) a client may offer before authenticating.
 *
 * Read straight from the table rather than cached. It is one
 * indexed primary-key lookup per app launch, and a maintenance
 * switch that takes effect a minute late because of a cache is
 * worse than the query — an admin PATCH is visible on the very
 * next config fetch.
 */
@Injectable()
export class PublicConfigService {
  private readonly logger = new Logger('PublicConfig');

  constructor(
    private readonly db: DbService,
    private readonly config: AppConfig,
  ) {}

  /**
   * Returns the values, or defaults when a key is absent.
   *
   * A missing row must not break app startup: the defaults say
   * "no minimum", "not in maintenance", COD on, Nepali, and no
   * support number — the seeded values, which is the safe
   * interpretation of an empty table. A malformed row (written
   * around the admin API's per-key schemas) likewise falls back
   * per key rather than throwing.
   */
  async read(): Promise<AppConfigResponse> {
    const rows = await this.db.query<{ key: string; value: unknown }>(
      `SELECT key, value
         FROM platform_settings
        WHERE key IN ('min_app_version', 'maintenance_mode', 'support_phone',
                      'default_language', 'cod_enabled')`,
    );

    const byKey = new Map(rows.map((row) => [row.key, row.value]));
    const maintenance = byKey.get('maintenance_mode') === true;
    const supportPhone = byKey.get('support_phone');
    const defaultLanguage = byKey.get('default_language');

    return {
      minAppVersion: this.readVersions(byKey.get('min_app_version')),
      maintenance,
      maintenanceMode: maintenance,
      supportPhone: typeof supportPhone === 'string' ? supportPhone : '',
      defaultLanguage: defaultLanguage === 'en' ? 'en' : 'ne',
      // Absent row is the seeded default (enabled); a present row
      // enables COD only when exactly JSON true — the placement
      // read's fail-closed rule, so config never promises COD the
      // checkout would refuse.
      codEnabled: !byKey.has('cod_enabled') || byKey.get('cod_enabled') === true,
      esewaEnabled: this.config.ESEWA_ENABLED,
      khaltiEnabled: this.config.KHALTI_ENABLED,
      emailVerificationEnabled: this.config.EMAIL_VERIFICATION_ENABLED,
      // WhatsApp is on exactly when fully configured — the same gate
      // OtpService.channelEnabled applies, read from config here so
      // the public answer cannot drift from the refusal.
      whatsappVerificationEnabled: Boolean(
        this.config.WHATSAPP_PHONE_NUMBER_ID &&
        this.config.WHATSAPP_ACCESS_TOKEN &&
        this.config.WHATSAPP_OTP_TEMPLATE_NAME,
      ),
      smsVerificationEnabled: this.config.SMS_VERIFICATION_ENABLED,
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
