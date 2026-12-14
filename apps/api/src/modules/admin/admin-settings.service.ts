import { Injectable } from '@nestjs/common';
// Value imports for injected classes: decorator metadata (ADR 0002).
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { DbService, type TxClient } from '../../db/db.service.js';
import type {
  PlatformSetting,
  PlatformSettingsResponse,
  UpdatePlatformSettingsBody,
} from '../../openapi/schemas/admin-settings.schema.js';
import {
  PLATFORM_SETTINGS_CATALOG,
  PLATFORM_SETTING_KEYS,
  auditSettingValue,
  settingValuesEqual,
  type PlatformSettingValue,
} from './admin-settings.rules.js';

type SettingRow = {
  key: string;
  value: unknown;
  description: string | null;
  updated_by: string | null;
  updated_at: Date | string;
};

/**
 * Platform settings admin (T7.02): read and patch the allowlisted
 * `platform_settings` keys.
 *
 * Reads go straight to the table — there is no settings cache
 * anywhere in the API (every consumer reads its key inside its
 * own transaction or job run, and `GET /app/config` reads per
 * request), so a committed patch is visible to the next read,
 * config fetch, placement and job run with nothing to bust.
 *
 * The PATCH is one transaction: the patched rows are locked
 * (`FOR UPDATE`, key order so concurrent patches cannot
 * deadlock), unchanged values write nothing, changed values
 * upsert with `updated_by` the admin. Validation happened in the
 * Zod pipe before the transaction opened, so an invalid patch
 * writes nothing at all — atomicity does not depend on rollback.
 *
 * Audit is the `store.approve` pairing (roadmap §3 rule 8): the
 * DB trigger snapshots each changed row as
 * `platform_settings.update`, and this service writes one
 * `settings.update` decision row for the whole patch carrying
 * every changed key old → new (support phone masked). A no-op
 * patch writes neither.
 */
@Injectable()
export class AdminSettingsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  /** Every allowlisted setting, catalog order, defaults filled. */
  async list(): Promise<PlatformSettingsResponse> {
    const rows = await this.db.query<SettingRow>(
      `SELECT key, value, description, updated_by, updated_at
         FROM platform_settings
        WHERE key = ANY($1::text[])`,
      [PLATFORM_SETTING_KEYS],
    );
    return { settings: toWire(rows) };
  }

  /**
   * Applies a partial patch atomically and answers the full
   * allowlisted list as committed, so the console renders exactly
   * what the next read would.
   */
  async update(
    caller: AuthenticatedUser,
    body: UpdatePlatformSettingsBody,
    options: { ip?: string | null } = {},
  ): Promise<PlatformSettingsResponse> {
    const entries = Object.entries(body).filter(
      (entry): entry is [string, PlatformSettingValue] => entry[1] !== undefined,
    );
    if (entries.length === 0) return this.list();

    return this.db.withTx(caller.id, async (client) => {
      const keys = entries.map(([key]) => key).sort();
      const { rows: current } = await client.query<SettingRow>(
        `SELECT key, value, description, updated_by, updated_at
           FROM platform_settings
          WHERE key = ANY($1::text[])
          ORDER BY key
            FOR UPDATE`,
        [keys],
      );
      const currentByKey = new Map(current.map((row) => [row.key, row]));
      const definitionByKey = new Map(
        PLATFORM_SETTINGS_CATALOG.map((definition) => [definition.key, definition]),
      );

      const oldData: Record<string, unknown> = {};
      const newData: Record<string, unknown> = {};
      for (const [key, value] of entries) {
        const definition = definitionByKey.get(key);
        // The strict schema admits only catalog keys; this is the
        // belt to that braces, never a reachable branch.
        if (definition === undefined) continue;
        const existing = currentByKey.get(key);
        const oldValue = existing?.value ?? definition.defaultValue;
        if (settingValuesEqual(oldValue, value)) continue;

        await client.query(
          `INSERT INTO platform_settings (key, value, description, updated_by)
           VALUES ($1, $2::jsonb, $3, $4)
           ON CONFLICT (key) DO UPDATE
              SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by`,
          [key, JSON.stringify(value), definition.description, caller.id],
        );
        oldData[key] = auditSettingValue(key, oldValue);
        newData[key] = auditSettingValue(key, value);
      }

      if (Object.keys(newData).length > 0) {
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.settingsUpdate,
          entityType: 'settings',
          entityId: null,
          oldData,
          data: newData,
          ip: options.ip ?? null,
        });
      }

      return { settings: toWire(await readAll(client)) };
    });
  }
}

async function readAll(client: TxClient): Promise<SettingRow[]> {
  const { rows } = await client.query<SettingRow>(
    `SELECT key, value, description, updated_by, updated_at
       FROM platform_settings
      WHERE key = ANY($1::text[])`,
    [PLATFORM_SETTING_KEYS],
  );
  return rows;
}

/**
 * Catalog order, defaults for absent rows. A stored value is
 * returned as stored even when malformed (a direct DB write
 * around the API): the admin read shows the truth so the console
 * can fix it with a PATCH, while consumers keep falling back to
 * their defaults until then.
 */
function toWire(rows: SettingRow[]): PlatformSetting[] {
  const byKey = new Map(rows.map((row) => [row.key, row]));
  return PLATFORM_SETTINGS_CATALOG.map((definition) => {
    const row = byKey.get(definition.key);
    return {
      key: definition.key,
      value: (row?.value ?? definition.defaultValue) as PlatformSetting['value'],
      defaultValue: definition.defaultValue,
      // The catalog description, not the row's: it is kept current
      // with the setting's semantics (the 0001 seed text for
      // maintenance_mode predates the placement refusal).
      description: definition.description,
      updatedAt: row === undefined ? null : new Date(row.updated_at).toISOString(),
      updatedBy: row?.updated_by ?? null,
    };
  });
}
