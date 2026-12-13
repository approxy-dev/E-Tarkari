import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
// Value import: injected class, decorator metadata (ADR 0002).
import { DbService } from '../../db/db.service.js';
import type {
  AddressResponse,
  CreateAddressBody,
  UpdateAddressBody,
} from '../../openapi/schemas/addresses.schema.js';
import { ownershipFailure } from '../ownership/ownership.service.js';
import { AddressesRepository, type AddressRow } from './addresses.repository.js';

/**
 * The customer's address book (T2.15), role `customer` by the global
 * `RolesGuard` and repeated here for internal callers.
 *
 * Two invariants, held by serialising every mutation on the caller's user
 * row lock (see the repository) rather than by hoping requests do not
 * overlap:
 *
 *   1. At most {@link MAX_ACTIVE_ADDRESSES} live addresses. The count is
 *      read under the lock, so two parallel creates at nine addresses
 *      resolve to one success and one `ADDRESS_LIMIT_REACHED`, never
 *      eleven rows.
 *   2. Exactly one default whenever any live address exists. The first
 *      address is forced default, a default switch is unset-then-set in
 *      one transaction, deleting the default promotes the most recently
 *      created survivor, and unsetting the only address's default is a
 *      422 rather than a silent no-op or a default-less book.
 *
 * Cross-user access is the shared `ownershipFailure()` 404: another
 * customer's address, a deleted one and a made-up id are indistinguishable.
 */

/** Spec T2.15: max 10 active addresses per user. */
export const MAX_ACTIVE_ADDRESSES = 10;

/** Shape check only; the database remains the authority on existence. */
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class AddressesService {
  constructor(
    private readonly db: DbService,
    private readonly repo: AddressesRepository,
  ) {}

  async list(caller: AuthenticatedUser): Promise<AddressResponse[]> {
    this.requireCustomer(caller);
    const rows = await this.repo.listForUser(caller.id);
    return rows.map(toAddress);
  }

  async get(caller: AuthenticatedUser, addressId: string): Promise<AddressResponse> {
    this.requireCustomer(caller);
    if (!UUID_SHAPE.test(addressId)) ownershipFailure();
    const row = await this.repo.findForUser(caller.id, addressId);
    if (row === null) ownershipFailure();
    return toAddress(row);
  }

  async create(caller: AuthenticatedUser, body: CreateAddressBody): Promise<AddressResponse> {
    this.requireCustomer(caller);
    const row = await this.db.withTx(
      caller.id,
      async (client) => {
        if (!(await this.repo.lockCustomer(client, caller.id))) throw Errors.unauthorized();

        const count = await this.repo.countForUser(client, caller.id);
        if (count >= MAX_ACTIVE_ADDRESSES) {
          throw new AppError('ADDRESS_LIMIT_REACHED', { max: MAX_ACTIVE_ADDRESSES });
        }

        // The first address is the default whatever the client sent: a book
        // with addresses but no default would leave checkout guessing.
        const isDefault = count === 0 || body.isDefault === true;
        if (isDefault && count > 0) await this.repo.unsetDefaults(client, caller.id);

        return this.repo.insert(client, caller.id, body, isDefault);
      },
      // A default-switch conflict can only come from a writer outside this
      // module (the user-row lock serialises ours); retrying re-reads the
      // count and the default under the lock.
      { retries: 2 },
    );
    return toAddress(row);
  }

  async update(
    caller: AuthenticatedUser,
    addressId: string,
    body: UpdateAddressBody,
  ): Promise<AddressResponse> {
    this.requireCustomer(caller);
    if (!UUID_SHAPE.test(addressId)) ownershipFailure();

    const row = await this.db.withTx(
      caller.id,
      async (client) => {
        if (!(await this.repo.lockCustomer(client, caller.id))) throw Errors.unauthorized();
        const current = await this.repo.lockForUser(client, caller.id, addressId);
        if (current === null) ownershipFailure();

        if (body.isDefault === false && current.is_default) {
          // Unsetting the default promotes the most recent other address;
          // with no other address there is nothing to promote, and the
          // exactly-one-default invariant wins over the request.
          const successor = await this.repo.mostRecentOtherId(client, caller.id, addressId);
          if (successor === null) {
            throw Errors.validation([{ field: 'isDefault', rule: 'sole_default' }]);
          }
          await this.repo.unsetDefaults(client, caller.id);
          await this.repo.setDefault(client, caller.id, successor);
        }

        const updated = await this.repo.update(client, caller.id, addressId, body);
        if (updated === null) ownershipFailure();

        if (body.isDefault === true && !current.is_default) {
          await this.repo.unsetDefaults(client, caller.id);
          await this.repo.setDefault(client, caller.id, addressId);
          // Re-read so the response carries the flag the switch just set,
          // not the one the field update returned.
          const reread = await this.repo.lockForUser(client, caller.id, addressId);
          if (reread === null) ownershipFailure();
          return reread;
        }
        // When the default was unset above, the field update ran after the
        // promotion, so its RETURNING already shows is_default = false.
        return updated;
      },
      { retries: 2 },
    );
    return toAddress(row);
  }

  async remove(caller: AuthenticatedUser, addressId: string): Promise<void> {
    this.requireCustomer(caller);
    if (!UUID_SHAPE.test(addressId)) ownershipFailure();

    await this.db.withTx(
      caller.id,
      async (client) => {
        if (!(await this.repo.lockCustomer(client, caller.id))) throw Errors.unauthorized();
        const current = await this.repo.lockForUser(client, caller.id, addressId);
        if (current === null) ownershipFailure();

        const deleted = await this.repo.softDelete(client, caller.id, addressId);
        if (!deleted) ownershipFailure();

        if (current.is_default) {
          const successor = await this.repo.mostRecentOtherId(client, caller.id, addressId);
          if (successor !== null) await this.repo.setDefault(client, caller.id, successor);
        }
      },
      { retries: 2 },
    );
  }

  private requireCustomer(caller: AuthenticatedUser): void {
    if (caller.role !== 'customer') throw Errors.forbidden();
  }
}

/** Row to wire shape, field by field — never a spread of the row. */
export function toAddress(row: AddressRow): AddressResponse {
  return {
    id: row.id,
    label: row.label,
    recipientName: row.recipient_name,
    recipientPhone: row.recipient_phone,
    addressText: row.address_text,
    landmark: row.landmark,
    district: row.district,
    municipality: row.municipality,
    wardNo: row.ward_no,
    tole: row.tole,
    latitude: row.latitude,
    longitude: row.longitude,
    isDefault: row.is_default,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}
