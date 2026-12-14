import { Injectable, Logger } from '@nestjs/common';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import { DbService, type TxClient } from '../../db/db.service.js';
import type {
  AdminAssignOrderBody,
  RiderAssignment,
  RiderAssignmentOffers,
} from '../../openapi/schemas/rider.schema.js';
import {
  DISPATCH_LOCATION_MAX_AGE_MINUTES,
  MAX_OPEN_OFFERS_LISTED,
  OFFER_TTL_SECONDS,
  offersToMake,
  parseDispatchRadiusM,
} from './dispatch.rules.js';
import {
  DispatchRepository,
  type AssignmentRow,
  type DispatchRiderRow,
  type OfferRow,
} from './dispatch.repository.js';
import { assertKycApproved, isLicenseExpiredOn, kathmanduDate } from './rider.rules.js';

/**
 * Push dispatch (T6.04), recorded in `docs/phase6-notes.md` §4.
 *
 * The DB does the atomic work; this service orchestrates policy
 * around it:
 *
 *   1. **Dispatch is synchronous in the ready transaction.** The
 *      store's `ready` transition inserts the offers before it
 *      commits, so a ready order and its offers exist together
 *      or not at all — no outbox, no window where the order is
 *      ready but undispatched. Push notification is Phase 7;
 *      offers are pull-read (`GET /me/rider/assignments`, polled
 *      while online). The audit actor for those offers is the
 *      store user whose transition caused them.
 *   2. **Five open offers, fifteen total, nearest first** within
 *      `dispatch_radius_m` (seeded 5000, migration 0012), to
 *      KYC-approved, licence-valid, `online` riders whose pin is
 *      at most five minutes old. A rider is never offered the
 *      same order twice in any status, so reject/expiry
 *      re-dispatch walks outward through the rider pool and
 *      stops; a spent order waits for the admin assign, the
 *      T6.05 pull listing and the T6.10 stale-ready alert.
 *   3. **Reject and expiry re-dispatch immediately**, topping
 *      the open round back up in the same transaction (reject)
 *      or the expiry job's per-order transaction. The expiry
 *      job runs every 15 seconds against 30-second offers, so a
 *      lapsed round is replaced within one interval.
 *   4. **Accept is judged under the order row lock** (the
 *      repository's lock order), so the race loser re-reads its
 *      offer as cancelled and answers
 *      `ASSIGNMENT_NOT_AVAILABLE` — the same code an expired,
 *      rejected or already-taken offer answers, with status
 *      params. The DB trigger assigns the order, busies the
 *      winner and cancels the other offers; nothing here
 *      duplicates that. Re-accepting your own live assignment
 *      and re-rejecting your own rejection are idempotent
 *      successes (client retries), writing no second audit row.
 *   5. **Admin manual assign has no availability override.** The
 *      insert guard requires KYC-approved and `online`, and
 *      weakening it for admins would let an order land on a
 *      rider who is not working. KYC is `KYC_REQUIRED`, `busy`
 *      is `RIDER_BUSY`, `offline` is `RIDER_OFFLINE` — the rider
 *      goes online, then the assign lands atomically through
 *      the same guards. An admin may assign a rider who
 *      rejected or let lapse this order's offer, and past the
 *      fifteen-offer cap: that override is the fallback's point.
 *   6. **Privacy:** an open offer carries the store, distances
 *      and the fee estimate, never the customer. Audit rows
 *      carry ids and the dispatch cause, never a location,
 *      distance, phone or address. There is no DB audit trigger
 *      on `rider_assignments`, so the API owns all four
 *      `assignment.*` events; offers cancelled as a side effect
 *      (winner accepted, rider went offline) write no row of
 *      their own — the accept/offline row is their record.
 */

/** How an offer round arose; carried on every `assignment.offer` audit row. */
export type DispatchVia = 'ready' | 'reject_redispatch' | 'expiry_redispatch';

/** Orders one expiry run re-judges; the 15-second cadence drains any backlog. */
export const ASSIGNMENT_EXPIRY_BATCH_LIMIT = 100;

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class DispatchService {
  private readonly logger = new Logger('Dispatch');

  constructor(
    private readonly db: DbService,
    private readonly repo: DispatchRepository,
    private readonly audit: AuditService,
  ) {}

  /**
   * Offers a ready order to the nearest eligible riders, inside
   * the caller's transaction. The order row is locked (again,
   * when the caller already holds it — the ready transition and
   * reject/expiry paths do), and an order that is no longer
   * waiting is a silent zero, not an error: dispatch is an
   * effect of the caller's work, never a reason to fail it.
   * Returns how many offers were made.
   */
  async offerReadyOrder(
    client: TxClient,
    orderId: string,
    context: { actorUserId: string | null; via: DispatchVia; ip?: string | null },
  ): Promise<number> {
    const order = await this.repo.lockOrder(client, orderId);
    if (order === null || order.status !== 'ready_for_pickup' || order.rider_id !== null) {
      return 0;
    }
    const counts = await this.repo.offerCounts(client, orderId);
    const toMake = offersToMake(counts.openOffers, counts.totalOffers);
    if (toMake === 0) return 0;

    const radiusM = parseDispatchRadiusM(await this.repo.dispatchRadiusSetting(client));
    const now = new Date();
    const candidates = await this.repo.candidates(client, {
      orderId,
      radiusM,
      locationFreshSince: new Date(now.getTime() - DISPATCH_LOCATION_MAX_AGE_MINUTES * 60_000),
      todayKathmandu: kathmanduDate(now),
      limit: toMake,
    });

    let offered = 0;
    for (const candidate of candidates) {
      const inserted = await this.repo.insertOffer(
        client,
        orderId,
        candidate.rider_id,
        OFFER_TTL_SECONDS,
      );
      await this.audit.record(client, {
        actorUserId: context.actorUserId,
        action: AUDIT_ACTIONS.assignmentOffer,
        entityType: 'assignment',
        entityId: inserted.id,
        data: {
          orderId,
          orderNumber: order.order_number,
          storeId: order.store_id,
          riderId: candidate.rider_id,
          via: context.via,
          radiusM,
          offerTtlSeconds: OFFER_TTL_SECONDS,
        },
        ip: context.ip ?? null,
      });
      offered += 1;
    }
    return offered;
  }

  /** `GET /me/rider/assignments`: the caller's open offers, soonest to expire first. */
  async listMine(caller: AuthenticatedUser): Promise<RiderAssignmentOffers> {
    this.requireRider(caller);
    return this.db.withTx(caller.id, async (client) => {
      const rider = await this.repo.riderByUserId(client, caller.id);
      if (rider === null) throw Errors.notFound('rider');
      const rows = await this.repo.listOffers(client, rider.id, MAX_OPEN_OFFERS_LISTED);
      return { items: rows.map(toOffer) };
    });
  }

  /**
   * `POST /me/rider/assignments/:id/accept`: take the offer.
   * The loser of the accept race, an expired offer and a
   * decided offer are the one 409 `ASSIGNMENT_NOT_AVAILABLE`.
   */
  async accept(
    caller: AuthenticatedUser,
    assignmentId: string,
    context: { ip?: string | null } = {},
  ): Promise<RiderAssignment> {
    this.requireRider(caller);
    if (!UUID_SHAPE.test(assignmentId)) throw Errors.notFound('assignment');
    return this.db.withTx(
      caller.id,
      async (client) => {
        const { rider, assignment } = await this.lockOwnAssignment(client, caller, assignmentId);
        // A retry of the accept that already won: the job is
        // theirs, answer it again rather than erroring a rider
        // who holds the order.
        if (
          assignment.status === 'accepted' &&
          assignment.order_rider_id === rider.id &&
          (assignment.order_status === 'rider_assigned' || assignment.order_status === 'picked_up')
        ) {
          return toAssignment(assignment);
        }
        if (assignment.status !== 'offered') {
          throw notAvailable({ assignmentStatus: assignment.status });
        }
        if (assignment.is_expired) {
          throw notAvailable({ assignmentStatus: 'offered', reason: 'expired' });
        }
        if (assignment.order_status !== 'ready_for_pickup' || assignment.order_rider_id !== null) {
          throw notAvailable({ orderStatus: assignment.order_status });
        }
        // Availability is re-judged at accept, not only at offer:
        // KYC may have been revoked or the licence lapsed since.
        // The order-transition trigger's KYC gate is the backstop.
        const lockedRider = await this.repo.riderById(client, rider.id, true);
        this.requireApprovedAndLicensed(lockedRider ?? rider);
        if ((lockedRider ?? rider).status !== 'online') {
          throw notAvailable({ riderStatus: (lockedRider ?? rider).status });
        }
        const updated = await this.repo.respondToOffer(client, assignmentId, 'accepted');
        if (updated !== 1) throw notAvailable({ assignmentStatus: assignment.status });
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.assignmentAccept,
          entityType: 'assignment',
          entityId: assignmentId,
          oldData: { status: 'offered' },
          data: {
            orderId: assignment.order_id,
            orderNumber: assignment.order_number,
            storeId: assignment.store_id,
            riderId: rider.id,
            via: 'rider_accept',
          },
          ip: context.ip ?? null,
        });
        const row = await this.repo.assignmentById(client, assignmentId);
        if (row === null) throw Errors.notFound('assignment');
        return toAssignment(row);
      },
      // A deadlock against the winner's trigger (or an offline
      // flip cancelling this offer) rolls back whole; the re-run
      // re-judges under the locks and answers the decided state.
      { retries: 2 },
    );
  }

  /**
   * `POST /me/rider/assignments/:id/reject`: decline the offer
   * and immediately re-dispatch to the next riders, in the same
   * transaction, so the order never waits for the expiry job
   * because one rider said no.
   */
  async reject(
    caller: AuthenticatedUser,
    assignmentId: string,
    context: { ip?: string | null } = {},
  ): Promise<RiderAssignment> {
    this.requireRider(caller);
    if (!UUID_SHAPE.test(assignmentId)) throw Errors.notFound('assignment');
    return this.db.withTx(
      caller.id,
      async (client) => {
        const { rider, assignment } = await this.lockOwnAssignment(client, caller, assignmentId);
        // A retry of a rejection already recorded: no second
        // flip, no second re-dispatch, no second audit row.
        if (assignment.status === 'rejected') return toAssignment(assignment);
        if (assignment.status !== 'offered') {
          throw notAvailable({ assignmentStatus: assignment.status });
        }
        const updated = await this.repo.respondToOffer(client, assignmentId, 'rejected');
        if (updated !== 1) throw notAvailable({ assignmentStatus: assignment.status });
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.assignmentReject,
          entityType: 'assignment',
          entityId: assignmentId,
          oldData: { status: 'offered' },
          data: {
            orderId: assignment.order_id,
            orderNumber: assignment.order_number,
            storeId: assignment.store_id,
            riderId: rider.id,
          },
          ip: context.ip ?? null,
        });
        // Top the round back up from the next-nearest riders.
        // A decided order (cancelled while offered) offers
        // nothing — offerReadyOrder judges that itself.
        await this.offerReadyOrder(client, assignment.order_id, {
          actorUserId: caller.id,
          via: 'reject_redispatch',
          ip: context.ip ?? null,
        });
        const row = await this.repo.assignmentById(client, assignmentId);
        if (row === null) throw Errors.notFound('assignment');
        return toAssignment(row);
      },
      { retries: 2 },
    );
  }

  /**
   * `POST /admin/orders/:id/assign`: the manual fallback. The
   * assignment is created already-accepted through the same DB
   * guards a rider accept passes; there is no KYC or online
   * override (decision 5 above).
   */
  async adminAssign(
    caller: AuthenticatedUser,
    orderId: string,
    body: AdminAssignOrderBody,
    context: { ip?: string | null } = {},
  ): Promise<RiderAssignment> {
    if (caller.role !== 'admin') throw Errors.forbidden();
    if (!UUID_SHAPE.test(orderId)) throw Errors.notFound('order');
    return this.db.withTx(
      caller.id,
      async (client) => {
        const order = await this.repo.lockOrder(client, orderId);
        if (order === null) throw Errors.notFound('order');
        if (order.status !== 'ready_for_pickup' || order.rider_id !== null) {
          throw new AppError('INVALID_ORDER_STATE', {
            fromStatus: order.status,
            requiredStatus: 'ready_for_pickup',
          });
        }
        const rider = await this.repo.riderById(client, body.riderId, true);
        if (rider === null) throw Errors.notFound('rider');
        this.requireApprovedAndLicensed(rider);
        if (rider.status === 'busy') throw new AppError('RIDER_BUSY');
        if (rider.status === 'offline') {
          throw new AppError('RIDER_OFFLINE', { riderStatus: rider.status });
        }
        const inserted = await this.repo.insertAccepted(
          client,
          orderId,
          rider.id,
          OFFER_TTL_SECONDS,
        );
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.assignmentAccept,
          entityType: 'assignment',
          entityId: inserted.id,
          data: {
            orderId,
            orderNumber: order.order_number,
            storeId: order.store_id,
            riderId: rider.id,
            via: 'admin_manual',
          },
          ip: context.ip ?? null,
        });
        const row = await this.repo.assignmentById(client, inserted.id);
        if (row === null) throw Errors.notFound('assignment');
        return toAssignment(row);
      },
      { retries: 2 },
    );
  }

  /**
   * The assignment-expiry job's work (T6.04): flip stale open
   * offers to `expired` and re-offer each still-waiting order
   * to the next riders. Per order, in its own null-actor
   * transaction under the order row lock (the order-expiry
   * pattern): an accept or reject that locks first wins, this
   * run then flips nothing of theirs, and a rerun is a no-op —
   * which is also the idempotence. One poisoned order counts
   * as `failed` and is retried next run instead of blocking
   * every later expiry behind it.
   */
  async expireStaleOffers(nowMs: number): Promise<{
    expired: number;
    reoffered: number;
    failed: number;
  }> {
    const now = new Date(nowMs);
    const orderIds = await this.db.withTx(null, (client) =>
      this.repo.staleOfferOrderIds(client, now, ASSIGNMENT_EXPIRY_BATCH_LIMIT),
    );
    let expired = 0;
    let reoffered = 0;
    let failed = 0;
    for (const orderId of orderIds) {
      try {
        const result = await this.db.withTx(
          null,
          async (client) => {
            const order = await this.repo.lockOrder(client, orderId);
            if (order === null) return { expired: 0, reoffered: 0 };
            const flipped = await this.repo.expireStaleOffers(client, orderId, now);
            for (const offer of flipped) {
              await this.audit.record(client, {
                actorUserId: null,
                action: AUDIT_ACTIONS.assignmentExpire,
                entityType: 'assignment',
                entityId: offer.id,
                oldData: { status: 'offered' },
                data: {
                  orderId: offer.order_id,
                  orderNumber: offer.order_number,
                  storeId: offer.store_id,
                  riderId: offer.rider_id,
                  expiresAt: offer.expires_at.toISOString(),
                },
              });
            }
            const made =
              flipped.length > 0
                ? await this.offerReadyOrder(client, orderId, {
                    actorUserId: null,
                    via: 'expiry_redispatch',
                  })
                : 0;
            return { expired: flipped.length, reoffered: made };
          },
          { retries: 2 },
        );
        expired += result.expired;
        reoffered += result.reoffered;
      } catch (error) {
        failed += 1;
        this.logger.error(
          `assignment-expiry could not expire offers for order ${orderId}: ` +
            `${(error as Error).message}. It stays offered; the next run retries it.`,
        );
      }
    }
    if (expired > 0) {
      this.logger.warn(
        `assignment-expiry expired ${expired} stale offer(s) and ` +
          `re-offered ${reoffered} to the next riders.`,
      );
    }
    return { expired, reoffered, failed };
  }

  /**
   * The caller's rider row and their assignment, locked in the
   * repository's order: order row, then assignment row. Another
   * rider's assignment and a missing one are the same 404.
   */
  private async lockOwnAssignment(
    client: TxClient,
    caller: AuthenticatedUser,
    assignmentId: string,
  ): Promise<{ rider: DispatchRiderRow; assignment: AssignmentRow }> {
    const rider = await this.repo.riderByUserId(client, caller.id);
    if (rider === null) throw Errors.notFound('rider');
    const orderId = await this.repo.assignmentOrderId(client, assignmentId, rider.id);
    if (orderId === null) throw Errors.notFound('assignment');
    await this.repo.lockOrder(client, orderId);
    const assignment = await this.repo.lockAssignmentForRider(client, assignmentId, rider.id);
    if (assignment === null) throw Errors.notFound('assignment');
    return { rider, assignment };
  }

  /** The T6.03 gate, restated for accept/admin-assign: approved KYC, licence in date. */
  private requireApprovedAndLicensed(rider: DispatchRiderRow): void {
    assertKycApproved(rider.kyc_status);
    if (isLicenseExpiredOn(rider.license_expiry, kathmanduDate(new Date()))) {
      throw new AppError('KYC_REQUIRED', { kycStatus: 'expired' });
    }
  }

  private requireRider(caller: AuthenticatedUser): void {
    if (caller.role !== 'rider') throw Errors.forbidden();
  }
}

/** The one 409 every untakeable offer answers, status params naming why. */
function notAvailable(params: Record<string, string>): AppError {
  return new AppError('ASSIGNMENT_NOT_AVAILABLE', params);
}

function toOffer(row: OfferRow): RiderAssignmentOffers['items'][number] {
  return {
    id: row.id,
    orderId: row.order_id,
    orderNumber: row.order_number,
    status: row.status,
    offeredAt: row.offered_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
    store: {
      id: row.store_id,
      nameEn: row.store_name_en,
      nameNe: row.store_name_ne,
      addressText: row.store_address_text,
      latitude: row.store_latitude,
      longitude: row.store_longitude,
    },
    pickupDistanceM: row.pickup_distance_m,
    deliveryDistanceM: row.delivery_distance_m,
    riderFeeEstimate: row.rider_fee_estimate,
    orderTotal: row.order_total,
    paymentMethod: row.payment_method,
    itemCount: row.item_count,
    readyAt: row.ready_at?.toISOString() ?? null,
  };
}

function toAssignment(row: AssignmentRow): RiderAssignment {
  return {
    id: row.id,
    orderId: row.order_id,
    orderNumber: row.order_number,
    riderId: row.rider_id,
    status: row.status,
    offeredAt: row.offered_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
    respondedAt: row.responded_at?.toISOString() ?? null,
    orderStatus: row.order_status,
  };
}
