import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Injectable } from '@nestjs/common';
// Value import: injected class, decorator metadata (ADR 0002).
import { AppConfig } from '../config/config.module.js';
import { Errors } from '../common/errors/app-error.js';
import { hmacSha256Hex, timingSafeEqualHex } from '../crypto/hex.js';
import {
  SIGNED_DOWNLOAD_MAX_TTL_SECONDS,
  type SignedDownloadUrl,
  type StoragePort,
  type StoredObjectStat,
  type StoredObjectStream,
  type UploadTarget,
} from './storage.port.js';
import {
  isPublicPurpose,
  parseStorageKey,
  type UploadContentType,
  type UploadPurpose,
} from './upload-policy.js';

/**
 * The development storage adapter: bytes on local disk (T3.02).
 *
 * Refused in production/staging by config validation — one instance's
 * disk is not object storage, and a redeploy would orphan every
 * confirmed file while its row kept promising it exists.
 *
 * Layout mirrors the key: `<STORAGE_LOCAL_DIR>/<purpose>/<uuid>.<ext>`.
 * Every key is re-validated against the minted shape and the resolved
 * path is checked to stay under the root before any filesystem call,
 * so neither a hostile URL nor a corrupted row can become a path
 * outside the storage root. The directory is created lazily on first
 * write, never at boot: booting the API (or a test that merely builds
 * the module graph) must not litter the working directory.
 *
 * Writes stream to a temp file in the purpose directory with a byte
 * cap, then rename into place: a reader never sees a partial object,
 * an aborted/oversize upload leaves nothing behind, and memory use is
 * one stream chunk regardless of file size. Files are `0600` and
 * directories `0700` where the platform honours modes — private
 * purposes (KYC documents) sit in the same tree as public images, so
 * the tree itself is not world-readable.
 */
@Injectable()
export class LocalStorageAdapter implements StoragePort {
  readonly name = 'local' as const;
  private readonly root: string;

  constructor(private readonly config: AppConfig) {
    // Relative roots resolve against the process working directory,
    // which is where the operator who set the variable was standing.
    this.root = path.resolve(config.STORAGE_LOCAL_DIR);
  }

  /** The resolved storage root. Exposed for tests and boot diagnostics. */
  get rootDir(): string {
    return this.root;
  }

  async createUploadTarget(input: {
    uploadId: string;
    storageKey: string;
    contentType: UploadContentType;
    sizeBytes: number;
    expiresAt: Date;
  }): Promise<UploadTarget> {
    // The local "presigned URL" is the API's own content route: same
    // PUT shape a real presigned URL would have, so clients write one
    // upload flow and only the URL's origin changes at T11.04. It is
    // API-relative; the client already knows the API origin, and a
    // relative URL cannot point at the wrong host behind a proxy.
    return {
      uploadUrl: `/api/v1/me/uploads/${input.uploadId}/content`,
      method: 'PUT',
      headers: { 'Content-Type': input.contentType },
    };
  }

  async receiveUpload(input: {
    storageKey: string;
    body: Readable;
    maxBytes: number;
  }): Promise<{ sizeBytes: number }> {
    const target = this.pathFor(input.storageKey);
    const dir = path.dirname(target);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const temp = path.join(dir, `.tmp-${randomUUID()}`);

    let received = 0;
    const cap = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length;
        if (received > input.maxBytes) {
          // Discard rather than destroy: killing the request stream
          // mid-body races the 422 response and clients see a reset
          // instead of the error envelope. The service rejects a
          // mismatched Content-Length before streaming, so this path
          // is the chunked-encoding remainder; draining it is bounded
          // by the server request timeout, and nothing beyond the cap
          // is ever written or held in memory. The flush below then
          // fails the upload and the temp file is removed.
          callback(null);
          return;
        }
        callback(null, chunk);
      },
      flush(callback) {
        if (received > input.maxBytes) {
          callback(Errors.validation([{ field: 'sizeBytes', rule: 'too_big' }]));
          return;
        }
        callback(null);
      },
    });

    try {
      await pipeline(input.body, cap, createWriteStream(temp, { mode: 0o600 }));
      await rename(temp, target);
    } catch (error) {
      await unlink(temp).catch(() => undefined);
      throw error;
    }
    return { sizeBytes: received };
  }

  async statObject(storageKey: string): Promise<StoredObjectStat | null> {
    try {
      const info = await stat(this.pathFor(storageKey));
      if (!info.isFile()) return null;
      return { sizeBytes: info.size };
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  async readPrefix(storageKey: string, bytes: number): Promise<Buffer | null> {
    let handle;
    try {
      handle = await open(this.pathFor(storageKey), 'r');
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
    try {
      const buffer = Buffer.alloc(bytes);
      const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  async openReadStream(storageKey: string): Promise<StoredObjectStream | null> {
    const filePath = this.pathFor(storageKey);
    let info;
    try {
      info = await stat(filePath);
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
    if (!info.isFile()) return null;
    return { stream: createReadStream(filePath), sizeBytes: info.size };
  }

  async deleteObject(storageKey: string): Promise<void> {
    try {
      await unlink(this.pathFor(storageKey));
    } catch (error) {
      if (isMissing(error)) return;
      throw error;
    }
  }

  async markObjectConfirmed(): Promise<void> {
    // No bucket lifecycle on local disk; the cleanup job is the
    // only sweeper and it reads rows, not tags.
  }

  publicUrl(storageKey: string, purpose: UploadPurpose): string | null {
    // Defence in depth: the service already refuses to ask for private
    // purposes, but the adapter will not mint a public URL for one
    // even if a future caller forgets.
    if (!isPublicPurpose(purpose)) return null;
    if (!parseStorageKey(storageKey)) return null;
    return `/api/v1/uploads/${storageKey}`;
  }

  /**
   * Mints the local signed download URL (T6.02):
   * `/api/v1/uploads/signed/<key>?expires=<unix>&actor=<uuid>&signature=<hmac>`.
   *
   * The signature is `HMAC-SHA256(HMAC_KEY,
   * "signed-download|v1|<key>|<expires>|<actor>")` — domain-separated
   * from every other HMAC use (OTP, rider identity hashes), and
   * binding the minting admin so the download audit can name who
   * the capability was minted for even though the fetch itself is
   * unauthenticated. A missing `HMAC_KEY` fails loud through
   * `requireSecret`, like every other signing path; there is no
   * unsigned fallback. The URL is a bearer capability for a
   * private document: callers never log it (the logger also strips
   * query strings), and the TTL cap is enforced here, not trusted
   * to the caller.
   */
  async createSignedDownloadUrl(input: {
    storageKey: string;
    purpose: UploadPurpose;
    actorUserId: string;
    expiresAt: Date;
  }): Promise<SignedDownloadUrl> {
    const parsed = parseStorageKey(input.storageKey);
    if (!parsed || parsed.purpose !== input.purpose || isPublicPurpose(input.purpose)) {
      throw Errors.notFound('upload');
    }
    const expiresUnix = Math.floor(input.expiresAt.getTime() / 1000);
    const nowUnix = Math.floor(Date.now() / 1000);
    if (
      !Number.isFinite(expiresUnix) ||
      expiresUnix <= nowUnix ||
      expiresUnix - nowUnix > SIGNED_DOWNLOAD_MAX_TTL_SECONDS
    ) {
      throw Errors.validation([{ field: 'expiresAt', rule: 'signed_url_ttl' }]);
    }
    const signature = this.signDownload(input.storageKey, expiresUnix, input.actorUserId);
    const query = new URLSearchParams({
      expires: String(expiresUnix),
      actor: input.actorUserId,
      signature,
    });
    return {
      url: `/api/v1/uploads/signed/${input.storageKey}?${query.toString()}`,
      expiresAt: new Date(expiresUnix * 1000),
    };
  }

  /**
   * Verifies a presented signed grant. Expired, tampered and
   * malformed are one `false` (the caller 404s); the comparison is
   * constant-time. No filesystem or DB touch happens here — a
   * forged grant costs one HMAC, nothing more.
   */
  async verifySignedDownload(input: {
    storageKey: string;
    actorUserId: string;
    expiresAt: number;
    signature: string;
    now?: Date;
  }): Promise<boolean> {
    const parsed = parseStorageKey(input.storageKey);
    if (!parsed || isPublicPurpose(parsed.purpose)) return false;
    if (!Number.isInteger(input.expiresAt)) return false;
    const nowUnix = Math.floor((input.now ?? new Date()).getTime() / 1000);
    if (input.expiresAt <= nowUnix) return false;
    // A grant minted further out than the cap was not minted here,
    // however good its signature looks (key compromise aside, the
    // cap is the policy).
    if (input.expiresAt - nowUnix > SIGNED_DOWNLOAD_MAX_TTL_SECONDS) return false;
    const expected = this.signDownload(input.storageKey, input.expiresAt, input.actorUserId);
    return timingSafeEqualHex(expected, input.signature.toLowerCase());
  }

  /** The signed-download HMAC. The key never leaves config. */
  private signDownload(storageKey: string, expiresUnix: number, actorUserId: string): string {
    return hmacSha256Hex(
      this.config.requireSecret('HMAC_KEY'),
      `signed-download|v1|${storageKey}|${expiresUnix}|${actorUserId}`,
    );
  }

  /**
   * Key -> absolute path, or a 404-shaped refusal.
   *
   * A malformed key is answered as NOT_FOUND, not a validation error:
   * keys arrive from URLs (the public route), and distinguishing
   * "malformed" from "absent" only helps probing. The containment
   * check is belt-and-braces behind the shape check — the shape
   * already forbids `..`, but the filesystem call should not depend
   * on a regex staying correct forever.
   */
  private pathFor(storageKey: string): string {
    const parsed = parseStorageKey(storageKey);
    if (!parsed) throw Errors.notFound('upload');
    const resolved = path.resolve(this.root, parsed.purpose, parsed.fileName);
    if (!resolved.startsWith(this.root + path.sep)) throw Errors.notFound('upload');
    return resolved;
  }
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as NodeJS.ErrnoException).code === 'ENOENT'
  );
}
