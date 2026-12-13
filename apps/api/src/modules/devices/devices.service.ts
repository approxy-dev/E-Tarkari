import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { Errors } from '../../common/errors/app-error.js';
// Value import: injected class, decorator metadata (ADR 0002).
import { DbService } from '../../db/db.service.js';
import type {
  DeviceResponse,
  RegisterDeviceBody,
  UnregisterDeviceBody,
} from '../../openapi/schemas/devices.schema.js';
import { DevicesRepository, type DeviceRow } from './devices.repository.js';

/**
 * Device-token registration (T2.16), any role by the global `RolesGuard`:
 * customers, riders and console users all receive push notifications, and
 * the token is scoped to the caller's id from the verified session — no
 * method here accepts a target user id.
 *
 * Two bounds the spec does not state, both decided here and recorded in
 * `docs/phase2-notes.md` §21:
 *
 *   1. At most {@link MAX_DEVICES_PER_USER} devices per user. Registration
 *      beyond the cap prunes the least recently seen devices in the same
 *      transaction rather than refusing: the device in the caller's hand
 *      is the one that must work, and a stale install from two phones ago
 *      is exactly what should fall off. Without a bound, one account
 *      could accumulate unbounded 4 KB rows and every notification would
 *      fan out to all of them.
 *   2. Unregistering is idempotent and silent about other users' tokens
 *      (the controller answers 204 either way), so the endpoint cannot be
 *      used to probe whether a token is registered or to whom.
 *
 * Every mutation serialises on the caller's user row (see the repository),
 * so the cap is decided against a stable set and registration cannot race
 * account deletion. `retries: 2` is the backstop for the one deadlock the
 * lock cannot prevent: two users swapping tokens while both prune.
 */

/**
 * The per-user device cap. Twenty is far beyond a person (phone, tablet,
 * a few browser installs, a work phone) while still bounding storage and
 * push fan-out per account.
 */
export const MAX_DEVICES_PER_USER = 20;

@Injectable()
export class DevicesService {
  constructor(
    private readonly db: DbService,
    private readonly repo: DevicesRepository,
  ) {}

  /**
   * `PUT /me/devices`: register or refresh this device. Idempotent — the
   * same token registered twice is one row with a newer `last_seen_at` —
   * and a token held by another user is reassigned to the caller (shared
   * phone). The response never carries the token back.
   */
  async register(caller: AuthenticatedUser, body: RegisterDeviceBody): Promise<DeviceResponse> {
    const row = await this.db.withTx(
      caller.id,
      async (client) => {
        if (!(await this.repo.lockLiveUser(client, caller.id))) throw Errors.unauthorized();

        const device = await this.repo.upsert(client, caller.id, body.pushToken, body.platform);
        // Keep this device plus the most recent others up to the cap; the
        // repository excludes the just-registered row from the prune set.
        await this.repo.pruneBeyondCap(client, caller.id, device.id, MAX_DEVICES_PER_USER - 1);
        return device;
      },
      { retries: 2 },
    );
    return toDevice(row);
  }

  /**
   * `DELETE /me/devices`: unregister this device. Only the caller's own
   * row can go; another user's token, an unknown token and an already
   * removed token are all the same silent success, so the answer reveals
   * nothing about anyone else's registrations.
   */
  async unregister(caller: AuthenticatedUser, body: UnregisterDeviceBody): Promise<void> {
    await this.db.withTx(
      caller.id,
      async (client) => {
        if (!(await this.repo.lockLiveUser(client, caller.id))) throw Errors.unauthorized();
        await this.repo.deleteForUser(client, caller.id, body.pushToken);
      },
      { retries: 2 },
    );
  }
}

/** Row to wire shape, field by field — never a spread of the row. */
export function toDevice(row: DeviceRow): DeviceResponse {
  return {
    platform: row.platform,
    lastSeenAt: row.last_seen_at.toISOString(),
  };
}
