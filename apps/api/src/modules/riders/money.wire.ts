import { Logger } from '@nestjs/common';
import { Errors } from '../../common/errors/app-error.js';
import { decodeCursor } from '../../common/pagination/pagination.js';
import type { EncryptionService } from '../../crypto/crypto.module.js';
import type {
  AdminRiderPayout,
  RiderEarning,
  RiderPayout,
  RiderPayoutEarning,
} from '../../openapi/schemas/rider.schema.js';
import type { RiderEarningRow, RiderPayoutEarningRow, RiderPayoutRow } from './money.repository.js';
import { maskAccountRef, signedMoneyToPaisa } from './money.rules.js';
import { moneyToPaisa, paisaToMoney } from './redesign.rules.js';

/**
 * Wire rendering shared by the rider money service and the admin
 * payout service (T6.08): one shape per fact, whichever surface
 * answers it. The account reference is decrypted only to mask
 * it; an undecryptable row (a legacy plaintext reference, a seed
 * row) answers `null` with a warning naming only the payout id —
 * the admin-KYC masked-null precedent — never the value.
 */

/** AAD purpose binding the ciphertext to its column (the KYC naming). */
export const ACCOUNT_REF_PURPOSE = 'rider_payouts.account_ref';

const logger = new Logger('RiderMoney');
/** Payout ids already warned about (a legacy row warns once, not per read). */
const warnedUndecryptable = new Set<string>();

/** The masked account reference for a row, or null (cash / undecryptable). */
export function maskedAccountRef(
  encryption: EncryptionService,
  row: Pick<RiderPayoutRow, 'id' | 'account_ref'>,
): string | null {
  if (row.account_ref === null) return null;
  try {
    const plaintext = encryption.decrypt(
      ACCOUNT_REF_PURPOSE,
      Buffer.from(row.account_ref, 'base64'),
    );
    return maskAccountRef(plaintext);
  } catch {
    if (!warnedUndecryptable.has(row.id)) {
      warnedUndecryptable.add(row.id);
      logger.warn(`Payout ${row.id} account reference cannot be decrypted; answering masked null`);
    }
    return null;
  }
}

/**
 * The plaintext account reference, for the idempotent-replay
 * comparison only. Null when absent or undecryptable (which then
 * cannot equal a supplied reference — the replay conflicts,
 * rather than guessing).
 */
export function decryptedAccountRef(
  encryption: EncryptionService,
  row: Pick<RiderPayoutRow, 'account_ref'>,
): string | null {
  if (row.account_ref === null) return null;
  try {
    return encryption.decrypt(ACCOUNT_REF_PURPOSE, Buffer.from(row.account_ref, 'base64'));
  } catch {
    return null;
  }
}

export function toPayoutWire(encryption: EncryptionService, row: RiderPayoutRow): RiderPayout {
  return {
    id: row.id,
    riderId: row.rider_id,
    type: signedMoneyToPaisa(row.amount) < 0n ? 'cod_remittance' : 'payout',
    amount: row.amount,
    method: row.method,
    accountRefMasked: maskedAccountRef(encryption, row),
    status: row.status,
    note: row.note,
    reference: row.reference,
    earningsCount: row.earnings_count,
    requestedAt: row.requested_at.toISOString(),
    processedAt: row.processed_at?.toISOString() ?? null,
  };
}

export function toAdminPayoutWire(
  encryption: EncryptionService,
  row: RiderPayoutRow,
): AdminRiderPayout {
  return {
    ...toPayoutWire(encryption, row),
    rider: {
      id: row.rider_id,
      userId: row.rider_user_id as string,
      fullName: row.rider_full_name as string,
      phone: row.rider_phone as string,
    },
  };
}

export function toEarningWire(row: RiderEarningRow): RiderEarning {
  return {
    id: row.id,
    orderId: row.order_id,
    orderNumber: row.order_number,
    baseFee: row.base_fee,
    distanceBonus: row.distance_bonus,
    tipAmount: row.tip_amount,
    adjustment: row.adjustment,
    totalAmount: row.total_amount,
    status: row.status,
    payoutId: row.payout_id,
    breakdown:
      row.delivery_fee_snapshot === null ||
      row.commission_pct_snapshot === null ||
      row.commission_amount === null ||
      row.bonus_amount === null
        ? null
        : {
            deliveryFee: row.delivery_fee_snapshot,
            commissionPct: row.commission_pct_snapshot,
            commissionAmount: row.commission_amount,
            bonusAmount: row.bonus_amount,
            totalAmount: paisaToMoney(
              moneyToPaisa(row.commission_amount) + moneyToPaisa(row.bonus_amount),
            ),
            ruleId: row.commission_rule_id,
          },
    deliveredAt: row.delivered_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

export function toPayoutEarningWire(row: RiderPayoutEarningRow): RiderPayoutEarning {
  return {
    id: row.id,
    orderId: row.order_id,
    orderNumber: row.order_number,
    totalAmount: row.total_amount,
    status: row.status,
  };
}

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURSOR_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/** Shape check only; a malformed id is a nonexistent payout, not a 422. */
export function isPayoutIdShape(id: string): boolean {
  return UUID_SHAPE.test(id);
}

/** Decodes a money-list cursor, refusing anything the lists did not mint. */
export function parseMoneyCursor(raw: string | undefined): { c: string; id: string } | null {
  if (raw === undefined) return null;
  const cursor = decodeCursor<{ c: string; id: string }>(raw, {
    c: 'string',
    id: 'string',
  });
  if (!(CURSOR_TIMESTAMP.test(cursor.c) && UUID_SHAPE.test(cursor.id))) {
    throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
  }
  return cursor;
}
