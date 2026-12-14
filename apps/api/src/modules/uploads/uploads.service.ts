import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { Errors } from '../../common/errors/app-error.js';
// Value import: injected class, decorator metadata (ADR 0002).
import { DbService, type TxClient } from '../../db/db.service.js';
import type {
  ConfirmUploadResponse,
  CreateUploadBody,
  CreateUploadResponse,
  UploadContentResponse,
  UploadResponse,
} from '../../openapi/schemas/uploads.schema.js';
import { STORAGE_PORT, type StoragePort } from '../../storage/storage.port.js';
import {
  assertDeclaredUpload,
  generateStorageKey,
  isPublicPurpose,
  parseStorageKey,
  sniffContentType,
  SNIFF_PREFIX_BYTES,
  UPLOAD_TTL_SECONDS,
  type UploadContentType,
  type UploadPurpose,
} from '../../storage/upload-policy.js';
import { UploadsRepository, type UploadRow } from './uploads.repository.js';

/**
 * Upload grants (T3.02): create -> PUT bytes -> confirm -> attach.
 *
 * The row is the grant and the authority: owner, purpose, declared
 * type/size and the one-hour window are fixed at create and immutable
 * afterwards (column privileges in 0005). Bytes are verified at
 * confirm — existence, exact size, magic bytes against the declared
 * type — and only a confirmed row's fileKey may be attached by other
 * modules, through {@link UploadsService.assertOwnedConfirmedUpload}.
 *
 * Ownership answers are 404, never 403 (roadmap §3 rule 4): another
 * user's upload id, a malformed id and a nonexistent id are one
 * answer. The single exception is admin download of a private file,
 * which is audited. Purpose minting is the other 403: who may create
 * a grant for which purpose is role-gated in `create` (see
 * {@link assertPurposeAllowed}), because public purposes are served
 * to anyone holding the key — an ungated grant is free public image
 * hosting under the platform's name.
 *
 * Audit ownership: the API writes upload.create / upload.confirm /
 * upload.download (private only) inside the caller's transaction.
 * There is deliberately no DB audit trigger on file_uploads (0005):
 * it would copy the storage key of private documents into audit_logs.
 * Audit data carries purpose/type/size, never the key.
 *
 * Known residual: a content PUT racing its own confirm can replace
 * bytes after confirm verified the previous ones (same declared size
 * and type, since both are enforced on every PUT). Sequential misuse
 * is refused (PUT after confirm is 422); the concurrent case is a
 * client racing itself, and presigned S3 has the same shape. Holding
 * a row lock across a streamed upload would tie up a DB connection
 * for the transfer and die on the idle-transaction timeout.
 */

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A file ready to stream to the client. */
export interface UploadDownload {
  stream: Readable;
  sizeBytes: number;
  contentType: UploadContentType;
  /** Server-generated `<uuid>.<ext>`; safe for Content-Disposition. */
  fileName: string;
  purpose: UploadPurpose;
}

@Injectable()
export class UploadsService {
  private readonly logger = new Logger('Uploads');

  constructor(
    private readonly db: DbService,
    private readonly repo: UploadsRepository,
    private readonly audit: AuditService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {}

  /**
   * `POST /me/uploads`: validate against the purpose policy, mint the
   * target, then insert the pending grant and its audit row in one
   * transaction. Target first, so a failing adapter fails the
   * request without leaving a pending row for the cleanup job.
   */
  async create(
    caller: AuthenticatedUser,
    body: CreateUploadBody,
    options: { ip?: string | null } = {},
  ): Promise<CreateUploadResponse> {
    assertDeclaredUpload(body.purpose, body.contentType, body.sizeBytes);
    await this.assertPurposeAllowed(caller, body.purpose);

    const uploadId = randomUUID();
    const storageKey = generateStorageKey(body.purpose, body.contentType);
    const expiresAt = new Date(Date.now() + UPLOAD_TTL_SECONDS * 1000);
    const target = await this.storage.createUploadTarget({
      uploadId,
      storageKey,
      contentType: body.contentType,
      sizeBytes: body.sizeBytes,
      expiresAt,
    });

    const row = await this.db.withTx(caller.id, async (client) => {
      const inserted = await this.repo.insert(client, {
        id: uploadId,
        ownerUserId: caller.id,
        purpose: body.purpose,
        storageKey,
        contentType: body.contentType,
        sizeBytes: body.sizeBytes,
        expiresAt,
      });
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.uploadCreate,
        entityType: 'upload',
        entityId: inserted.id,
        data: {
          purpose: body.purpose,
          contentType: body.contentType,
          sizeBytes: body.sizeBytes,
        },
        ip: options.ip ?? null,
      });
      return inserted;
    });

    return {
      uploadId: row.id,
      fileKey: row.storage_key,
      uploadUrl: target.uploadUrl,
      method: target.method,
      headers: target.headers,
      purpose: row.purpose,
      contentType: row.content_type,
      sizeBytes: Number(row.size_bytes),
      status: 'pending',
      expiresAt: row.expires_at.toISOString(),
    };
  }

  /**
   * Who may mint a grant for each purpose (403 `FORBIDDEN` otherwise):
   *
   *   - `banner_image` / `category_image`: admin only — platform
   *     merchandising imagery, attached by admin flows;
   *   - `store_logo` / `store_banner`: admin, a store_owner (logo and
   *     banner are chosen during first-store onboarding, before any
   *     store exists to be affiliated with), or affiliated staff;
   *   - `product_image`: admin, or a user who owns or staffs
   *     (manager/staff) some live store — the people who can actually
   *     attach the file;
   *   - `rider_document`: rider only (their own KYC);
   *   - `return_photo`: customer only (their own returns).
   *
   * The purpose list is closed (`UPLOAD_PURPOSES`), so every purpose
   * has an explicit branch; a new purpose must add one here. The gate
   * runs before any storage target or row exists, so a refused mint
   * leaves nothing behind.
   */
  private async assertPurposeAllowed(
    caller: AuthenticatedUser,
    purpose: UploadPurpose,
  ): Promise<void> {
    switch (purpose) {
      case 'banner_image':
      case 'category_image':
        if (caller.role !== 'admin') throw Errors.forbidden();
        return;
      case 'store_logo':
      case 'store_banner':
      case 'product_image': {
        if (caller.role === 'admin') return;
        // First-store onboarding picks logo/banner before the store
        // exists; the store_owner role itself is console-gated.
        if (caller.role === 'store_owner' && purpose !== 'product_image') return;
        if (caller.role !== 'store_owner' && caller.role !== 'store_staff') {
          throw Errors.forbidden();
        }
        const affiliated = await this.db.withTx(caller.id, (client) =>
          this.repo.hasStoreAffiliation(client, caller.id),
        );
        if (!affiliated) throw Errors.forbidden();
        return;
      }
      case 'rider_document':
        if (caller.role !== 'rider') throw Errors.forbidden();
        return;
      case 'return_photo':
        if (caller.role !== 'customer') throw Errors.forbidden();
        return;
    }
  }

  /**
   * `PUT /me/uploads/:id/content` (local adapter): stream the raw body
   * to storage under the grant's exact declared size.
   *
   * The declared size is the cap: a mismatched Content-Length is
   * refused before streaming, the adapter discards anything past the
   * cap and fails the upload, and a short body is deleted rather than
   * left for confirm to trip over. Nothing is buffered in memory.
   */
  async receiveContent(
    caller: AuthenticatedUser,
    uploadId: string,
    body: Readable,
    headers: { contentType?: string; contentLength?: string },
  ): Promise<UploadContentResponse> {
    const row = await this.ownedRow(caller, uploadId);
    await this.assertPendingUnexpired(row);

    const declaredType = headers.contentType?.split(';')[0]?.trim().toLowerCase();
    if (declaredType !== row.content_type) {
      throw Errors.validation([{ field: 'contentType', rule: 'mismatch' }]);
    }
    const sizeBytes = Number(row.size_bytes);
    if (headers.contentLength !== undefined) {
      const contentLength = Number(headers.contentLength);
      if (!Number.isInteger(contentLength) || contentLength !== sizeBytes) {
        throw Errors.validation([{ field: 'sizeBytes', rule: 'mismatch' }]);
      }
    }

    const received = await this.storage.receiveUpload({
      storageKey: row.storage_key,
      body,
      maxBytes: sizeBytes,
    });
    if (received.sizeBytes !== sizeBytes) {
      // A truncated body must not sit under the key looking complete.
      await this.storage.deleteObject(row.storage_key).catch(() => undefined);
      throw Errors.validation([{ field: 'sizeBytes', rule: 'mismatch' }]);
    }
    return { uploadId: row.id, sizeBytes: received.sizeBytes, status: 'pending' };
  }

  /**
   * `POST /me/uploads/:id/confirm`: verify the bytes, then transition
   * pending -> confirmed and audit, in one transaction. Idempotent:
   * confirming a confirmed upload returns the same answer and writes
   * no second audit row.
   */
  async confirm(
    caller: AuthenticatedUser,
    uploadId: string,
    options: { ip?: string | null } = {},
  ): Promise<ConfirmUploadResponse> {
    const row = await this.ownedRow(caller, uploadId);
    if (row.status === 'confirmed') return this.toConfirmResponse(row);
    await this.assertPendingUnexpired(row);

    const sizeBytes = Number(row.size_bytes);
    const stat = await this.storage.statObject(row.storage_key);
    if (stat === null) {
      throw Errors.validation([{ field: 'file', rule: 'not_uploaded' }]);
    }
    if (stat.sizeBytes !== sizeBytes) {
      throw Errors.validation([{ field: 'sizeBytes', rule: 'mismatch' }]);
    }
    const prefix = await this.storage.readPrefix(row.storage_key, SNIFF_PREFIX_BYTES);
    if (prefix === null || !sniffContentType(prefix, row.content_type)) {
      throw Errors.validation([{ field: 'contentType', rule: 'magic_bytes_mismatch' }]);
    }
    // Retag before the row transitions (S3 lifecycle exemption).
    // If this throws, confirm fails and the client retries; the
    // reverse order could confirm a row whose object lifecycle
    // later deletes.
    await this.storage.markObjectConfirmed(row.storage_key);

    const confirmed = await this.db.withTx(caller.id, async (client) => {
      const updated = await this.repo.markConfirmed(client, caller.id, row.id, new Date());
      if (updated === null) {
        // Lost the race: a concurrent confirm transitioned first (or
        // the row expired under us). Re-read and answer from truth.
        const current = await this.repo.findForOwner(client, caller.id, row.id);
        if (current?.status === 'confirmed') return current;
        throw Errors.validation([{ field: 'status', rule: 'not_pending' }]);
      }
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.uploadConfirm,
        entityType: 'upload',
        entityId: updated.id,
        data: { purpose: updated.purpose, sizeBytes },
        ip: options.ip ?? null,
      });
      return updated;
    });
    return this.toConfirmResponse(confirmed);
  }

  /** `GET /me/uploads/:id`: the owner's view of one grant. */
  async get(caller: AuthenticatedUser, uploadId: string): Promise<UploadResponse> {
    const row = await this.ownedRow(caller, uploadId);
    return this.toUploadResponse(row);
  }

  /**
   * `GET /me/uploads/:id/download`: the confirmed bytes for the owner,
   * or for an admin (KYC review). Private downloads are audited;
   * public-purpose files are not, since anyone may fetch them anyway.
   */
  async download(
    caller: AuthenticatedUser,
    uploadId: string,
    options: { ip?: string | null } = {},
  ): Promise<UploadDownload> {
    if (!UUID_SHAPE.test(uploadId)) throw Errors.notFound('upload');
    const row = await this.db.withTx(caller.id, (client) =>
      caller.role === 'admin'
        ? this.repo.findById(client, uploadId)
        : this.repo.findForOwner(client, caller.id, uploadId),
    );
    if (row === null) throw Errors.notFound('upload');
    if (row.status !== 'confirmed') {
      throw Errors.validation([{ field: 'status', rule: 'not_confirmed' }]);
    }

    const opened = await this.storage.openReadStream(row.storage_key);
    if (opened === null) {
      // A confirmed row whose bytes are gone is an operator problem
      // (disk loss, lifecycle misconfiguration), not a client error.
      this.logger.error(`confirmed upload ${row.id} has no stored object`);
      throw Errors.internal('confirmed upload object is missing');
    }

    if (!isPublicPurpose(row.purpose)) {
      try {
        await this.db.withTx(caller.id, (client) =>
          this.audit.record(client, {
            actorUserId: caller.id,
            action: AUDIT_ACTIONS.uploadDownload,
            entityType: 'upload',
            entityId: row.id,
            data: { purpose: row.purpose, ownerUserId: row.owner_user_id },
            ip: options.ip ?? null,
          }),
        );
      } catch (error) {
        // Do not leak the open file handle on the way out.
        opened.stream.destroy();
        throw error;
      }
    }
    return this.toDownload(row, opened);
  }

  /**
   * `GET /uploads/:purpose/:fileName`: a confirmed public-purpose
   * file, no authentication. Private purposes, pending/expired rows,
   * malformed keys and absent objects are all the same 404 — this
   * route must never become an oracle for private keys.
   */
  async publicFile(purpose: string, fileName: string): Promise<UploadDownload> {
    const storageKey = `${purpose}/${fileName}`;
    const parsed = parseStorageKey(storageKey);
    if (parsed === null || parsed.purpose !== purpose || !isPublicPurpose(parsed.purpose)) {
      throw Errors.notFound('upload');
    }
    const row = await this.db.withTx(null, (client) =>
      this.repo.findConfirmedByKey(client, storageKey),
    );
    if (row === null || !isPublicPurpose(row.purpose)) throw Errors.notFound('upload');
    const opened = await this.storage.openReadStream(row.storage_key);
    if (opened === null) throw Errors.notFound('upload');
    return this.toDownload(row, opened);
  }

  /**
   * `GET /uploads/signed/:purpose/:fileName` (T6.02): a private
   * document fetched with a short-lived signed URL, minted for an
   * admin by the KYC review detail read. The signature — over the
   * key, the expiry and the minting admin — is the credential, so
   * the route is public and the fetch needs no session (an
   * `<img>`/PDF viewer in the console cannot send a bearer
   * token). Expired, tampered, malformed and absent are the one
   * 404; public purposes are refused here too (they have the
   * public route, and a signed URL must never become a second,
   * unaudited way to fetch imagery). A successful fetch is
   * audited as `upload.download` under the minting admin, exactly
   * like the authenticated admin download — the capability is
   * short-lived, the record of its use is not. The signature and
   * URL are never logged or audited.
   */
  async signedFile(
    purpose: string,
    fileName: string,
    grant: { expires?: string; actor?: string; signature?: string },
    options: { ip?: string | null } = {},
  ): Promise<UploadDownload> {
    const storageKey = `${purpose}/${fileName}`;
    const parsed = parseStorageKey(storageKey);
    const expires = Number(grant.expires);
    if (
      parsed === null ||
      parsed.purpose !== purpose ||
      isPublicPurpose(parsed.purpose) ||
      grant.actor === undefined ||
      !UUID_SHAPE.test(grant.actor) ||
      grant.signature === undefined ||
      !Number.isInteger(expires)
    ) {
      throw Errors.notFound('upload');
    }
    const genuine = await this.storage.verifySignedDownload({
      storageKey,
      actorUserId: grant.actor,
      expiresAt: expires,
      signature: grant.signature,
    });
    if (!genuine) throw Errors.notFound('upload');
    const row = await this.db.withTx(grant.actor, (client) =>
      this.repo.findConfirmedByKey(client, storageKey),
    );
    if (row === null || isPublicPurpose(row.purpose)) throw Errors.notFound('upload');
    const opened = await this.storage.openReadStream(row.storage_key);
    if (opened === null) {
      this.logger.error(`confirmed upload ${row.id} has no stored object`);
      throw Errors.internal('confirmed upload object is missing');
    }
    try {
      await this.db.withTx(grant.actor, (client) =>
        this.audit.record(client, {
          actorUserId: grant.actor as string,
          action: AUDIT_ACTIONS.uploadDownload,
          entityType: 'upload',
          entityId: row.id,
          data: { purpose: row.purpose, ownerUserId: row.owner_user_id, via: 'signed_url' },
          ip: options.ip ?? null,
        }),
      );
    } catch (error) {
      opened.stream.destroy();
      throw error;
    }
    return this.toDownload(row, opened);
  }

  /**
   * The attach check for T3.03+ modules: the fileKey names a confirmed
   * upload owned by this user for exactly this purpose, or the attach
   * is a 422. Pass the caller's transaction client so the check and
   * the write that stores the key commit together; without one, a
   * short read transaction is opened.
   */
  async assertOwnedConfirmedUpload(
    ownerUserId: string,
    purpose: UploadPurpose,
    fileKey: string,
    client?: TxClient,
  ): Promise<UploadRow> {
    const parsed = parseStorageKey(fileKey);
    if (parsed === null || parsed.purpose !== purpose) {
      throw Errors.validation([{ field: 'fileKey', rule: 'not_owned_confirmed_upload' }]);
    }
    const row = client
      ? await this.repo.findOwnedConfirmedByKey(client, ownerUserId, purpose, fileKey)
      : await this.db.withTx(ownerUserId, (tx) =>
          this.repo.findOwnedConfirmedByKey(tx, ownerUserId, purpose, fileKey),
        );
    if (row === null) {
      throw Errors.validation([{ field: 'fileKey', rule: 'not_owned_confirmed_upload' }]);
    }
    return row;
  }

  /**
   * The attach check by upload id, for modules whose wire carries
   * ids rather than file keys (returns, T5.06): the id names a
   * confirmed upload owned by this user for exactly this purpose,
   * or the attach is a 422 on `field`. Another user's id, an
   * unconfirmed grant and a wrong purpose are one answer, so the
   * check is not an oracle for other users' uploads. Pass the
   * caller's transaction client so check and attach commit
   * together.
   */
  async assertOwnedConfirmedUploadById(
    ownerUserId: string,
    purpose: UploadPurpose,
    uploadId: string,
    client: TxClient,
    field = 'photoUploadIds',
  ): Promise<UploadRow> {
    const row = UUID_SHAPE.test(uploadId)
      ? await this.repo.findForOwner(client, ownerUserId, uploadId)
      : null;
    if (row === null || row.purpose !== purpose || row.status !== 'confirmed') {
      throw Errors.validation([{ field, rule: 'not_owned_confirmed_upload' }]);
    }
    return row;
  }

  /** The caller's row or the one 404. Malformed ids never reach Postgres. */
  private async ownedRow(caller: AuthenticatedUser, uploadId: string): Promise<UploadRow> {
    if (!UUID_SHAPE.test(uploadId)) throw Errors.notFound('upload');
    const row = await this.db.withTx(caller.id, (client) =>
      this.repo.findForOwner(client, caller.id, uploadId),
    );
    if (row === null) throw Errors.notFound('upload');
    return row;
  }

  /**
   * The grant must still be usable. A pending row past its window is
   * lazily marked expired (the cleanup job deletes it later) so the
   * stored status catches up with the answer the client just got.
   */
  private async assertPendingUnexpired(row: UploadRow): Promise<void> {
    if (row.status === 'confirmed') {
      throw Errors.validation([{ field: 'status', rule: 'already_confirmed' }]);
    }
    if (row.status === 'expired' || row.expires_at.getTime() <= Date.now()) {
      if (row.status === 'pending') {
        await this.db
          .withTx(row.owner_user_id, (client) => this.repo.markExpired(client, row.id))
          .catch(() => undefined);
      }
      throw Errors.validation([{ field: 'status', rule: 'expired' }]);
    }
  }

  private publicUrlFor(row: UploadRow): string | null {
    if (row.status !== 'confirmed' || !isPublicPurpose(row.purpose)) return null;
    return this.storage.publicUrl(row.storage_key, row.purpose);
  }

  private toUploadResponse(row: UploadRow): UploadResponse {
    const status =
      row.status === 'pending' && row.expires_at.getTime() <= Date.now() ? 'expired' : row.status;
    return {
      uploadId: row.id,
      fileKey: row.storage_key,
      purpose: row.purpose,
      contentType: row.content_type,
      sizeBytes: Number(row.size_bytes),
      status,
      publicUrl: this.publicUrlFor(row),
      expiresAt: row.expires_at.toISOString(),
      confirmedAt: row.confirmed_at?.toISOString() ?? null,
      createdAt: row.created_at.toISOString(),
    };
  }

  private toConfirmResponse(row: UploadRow): ConfirmUploadResponse {
    return {
      uploadId: row.id,
      fileKey: row.storage_key,
      status: 'confirmed',
      publicUrl: this.publicUrlFor(row),
      // confirmed_at is NOT NULL exactly when status is confirmed (0005 CHECK).
      confirmedAt: (row.confirmed_at as Date).toISOString(),
    };
  }

  private toDownload(
    row: UploadRow,
    opened: { stream: Readable; sizeBytes: number },
  ): UploadDownload {
    const parsed = parseStorageKey(row.storage_key);
    return {
      stream: opened.stream,
      sizeBytes: opened.sizeBytes,
      contentType: row.content_type,
      fileName: parsed?.fileName ?? 'file',
      purpose: row.purpose,
    };
  }
}
