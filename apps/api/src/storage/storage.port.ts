import type { Readable } from 'node:stream';
import type { UploadContentType, UploadPurpose } from './upload-policy.js';

/**
 * The object-storage port (T3.02), following the SMS provider pattern:
 * consumers take this interface, config chooses the adapter, and the
 * unimplemented adapter fails loudly instead of pretending.
 *
 * Two adapters exist:
 *   - `local` — development disk. The "presigned" upload URL points
 *     back at the API (`PUT /me/uploads/:id/content`), which streams
 *     the body to disk; public files are served by the API too.
 *   - `s3` — S3-compatible stub. Every operation that would touch a
 *     bucket throws `NOT_IMPLEMENTED` listing what a human must supply
 *     and decide (T11.04). Config already refuses `s3` without the
 *     full S3_* set and refuses `local` in production/staging, so
 *     there is no configuration in which uploads silently go nowhere.
 *
 * Keys are always server-generated (`generateStorageKey`); adapters
 * re-validate the shape before use (`parseStorageKey`).
 */

/** Token that injects the active {@link StoragePort}. */
export const STORAGE_PORT = Symbol('STORAGE_PORT');

/** Where and how the client sends the bytes for one grant. */
export interface UploadTarget {
  /** Absolute (S3 presigned) or API-relative (local) URL to PUT to. */
  uploadUrl: string;
  method: 'PUT';
  /** Headers the client must send verbatim (content type; S3 signing may add more). */
  headers: Record<string, string>;
}

/** What confirm needs to know about a stored object. */
export interface StoredObjectStat {
  sizeBytes: number;
}

/** A readable object plus its size, for download/public serving. */
export interface StoredObjectStream {
  stream: Readable;
  sizeBytes: number;
}

export interface StoragePort {
  readonly name: 'local' | 's3';

  /**
   * Mints the upload target for a grant. Called before the grant row
   * is inserted, so a stub adapter fails the create request without
   * leaving a pending row behind.
   */
  createUploadTarget(input: {
    uploadId: string;
    storageKey: string;
    contentType: UploadContentType;
    sizeBytes: number;
    expiresAt: Date;
  }): Promise<UploadTarget>;

  /**
   * Receives the bytes for a grant through the API itself (the local
   * adapter's upload URL). Streams with a hard cap — never buffers the
   * body in memory — and returns how many bytes were stored. The S3
   * adapter throws: its bytes go straight to the bucket, so this route
   * has nothing to receive.
   */
  receiveUpload(input: {
    storageKey: string;
    body: Readable;
    maxBytes: number;
  }): Promise<{ sizeBytes: number }>;

  /** Object metadata for confirm, or null when no object exists under the key. */
  statObject(storageKey: string): Promise<StoredObjectStat | null>;

  /** The first `bytes` of the object (magic-byte sniffing), or null when absent. */
  readPrefix(storageKey: string, bytes: number): Promise<Buffer | null>;

  /** Opens the object for serving, or null when absent. */
  openReadStream(storageKey: string): Promise<StoredObjectStream | null>;

  /** Deletes the object. Idempotent: a missing object is success. */
  deleteObject(storageKey: string): Promise<void>;

  /**
   * The public URL for a confirmed public-purpose object, or null when
   * this adapter cannot mint one (S3 without S3_PUBLIC_BASE_URL).
   * Callers must only ask for public purposes; private purposes never
   * get a public URL from any layer.
   */
  publicUrl(storageKey: string, purpose: UploadPurpose): string | null;
}
