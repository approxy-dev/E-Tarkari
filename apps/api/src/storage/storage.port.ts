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
 *   - `s3` — S3-compatible object storage (T11.04): presigned PUT
 *     uploads and presigned GET private downloads straight against
 *     the bucket, header-signed HEAD/GET/DELETE for confirm,
 *     cleanup and API-streamed downloads. Config refuses `s3`
 *     without the full S3_* set and refuses `local` in
 *     production/staging, so there is no configuration in which
 *     uploads silently go nowhere.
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

/**
 * The longest a signed private-download URL may live (T6.02,
 * roadmap §8: "signed URLs expire ≤ 5 min"). Adapters refuse to
 * mint past this, so no caller can quietly widen the window a
 * leaked KYC-document URL stays usable.
 */
export const SIGNED_DOWNLOAD_MAX_TTL_SECONDS = 5 * 60;

/** A minted signed download: the capability URL and when it dies. */
export interface SignedDownloadUrl {
  /** API-relative (local) or absolute (S3 presigned). A bearer capability: never log it. */
  url: string;
  expiresAt: Date;
}

export interface StoragePort {
  readonly name: 'local' | 's3';

  /**
   * Mints the upload target for a grant. Called before the grant row
   * is inserted, so a failing adapter fails the create request
   * without leaving a pending row behind.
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
   * adapter refuses: its bytes go straight to the bucket, so this
   * route has nothing to receive.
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
   * Marks the object confirmed at the storage layer, after confirm
   * verified size + magic bytes and before the row transitions.
   * Under S3 this retags the object from `etarkari-state=unconfirmed`
   * (bound into the presigned PUT) to `confirmed`, which is what
   * exempts it from the bucket lifecycle rule that expires
   * unconfirmed objects (docs/runbooks/storage.md §5) — a prefix
   * rule could not tell a confirmed KYC document from an abandoned
   * one. Failure fails the confirm (retryable, row still pending):
   * confirming without the retag would let lifecycle delete a live
   * file. The local adapter has no lifecycle and no-ops.
   */
  markObjectConfirmed(storageKey: string): Promise<void>;

  /**
   * The public URL for a confirmed public-purpose object, or null when
   * this adapter cannot mint one (S3 without S3_PUBLIC_BASE_URL).
   * Callers must only ask for public purposes; private purposes never
   * get a public URL from any layer.
   */
  publicUrl(storageKey: string, purpose: UploadPurpose): string | null;

  /**
   * Mints a short-lived signed download URL for a **private** object
   * (T6.02 KYC review). The URL is a bearer capability — whoever
   * holds it may fetch the bytes until it expires — so the TTL is
   * capped at {@link SIGNED_DOWNLOAD_MAX_TTL_SECONDS}, the minting
   * actor is bound into the signature (the download audit names
   * them), and callers must never log or audit the URL itself.
   * Public purposes are refused: they already have a public URL,
   * and signing one would only teach clients to treat imagery as
   * private. Under S3 the URL is a presigned GET against the
   * bucket and the actor binding is the mint-time audit row, not
   * the signature (see the adapter).
   */
  createSignedDownloadUrl(input: {
    storageKey: string;
    purpose: UploadPurpose;
    actorUserId: string;
    expiresAt: Date;
  }): Promise<SignedDownloadUrl>;

  /**
   * Whether a presented signed-download grant is genuine and live:
   * signature intact over key/expiry/actor and expiry still ahead.
   * Every failure — expired, tampered, malformed — is the same
   * `false`; the caller answers one 404 so the route is not an
   * oracle for which part was wrong. Only adapters whose signed
   * URLs point back at this API can verify (local); under S3 the
   * URLs point at the bucket, the provider verifies, and this
   * answers `false` so the route keeps its one-404 shape.
   */
  verifySignedDownload(input: {
    storageKey: string;
    actorUserId: string;
    /** Unix seconds, as minted into the URL. */
    expiresAt: number;
    signature: string;
    /** Injectable clock for tests; defaults to now. */
    now?: Date;
  }): Promise<boolean>;
}
