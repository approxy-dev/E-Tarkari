import { randomUUID } from 'node:crypto';
import { Errors } from '../common/errors/app-error.js';

/**
 * The upload policy (T3.02): every purpose, its audience, its content
 * types and its size cap, in one file.
 *
 * This is the single source the controller validation, the service, the
 * OpenAPI schemas and the tests all read. Migration `0005` mirrors the
 * purpose/content-type allowlists and the 10 MiB ceiling as CHECKs —
 * the database is the backstop, this file is the policy. Adding a
 * purpose means adding it here, in a forward-only migration, and
 * deciding its audience below; there is no default audience to fall
 * into by accident.
 */

/** Every purpose a client may ask for. Mirrors the `file_uploads.purpose` CHECK. */
export const UPLOAD_PURPOSES = [
  'store_logo',
  'store_banner',
  'product_image',
  'category_image',
  'banner_image',
  'rider_document',
  'return_photo',
] as const;
export type UploadPurpose = (typeof UPLOAD_PURPOSES)[number];

/** Every content type any purpose accepts. Mirrors the `content_type` CHECK. */
export const UPLOAD_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;
export type UploadContentType = (typeof UPLOAD_CONTENT_TYPES)[number];

const MIB = 1024 * 1024;

export interface UploadPurposePolicy {
  /**
   * `public` purposes are served to anyone who holds the key (catalog
   * imagery); `private` purposes (KYC documents, return photos) never
   * get a public URL and are downloadable only by their owner or an
   * admin. This flag is the whole decision — no route re-derives it.
   */
  audience: 'public' | 'private';
  contentTypes: readonly UploadContentType[];
  maxSizeBytes: number;
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/**
 * Caps, decided in docs/phase3-notes.md §2: catalog/banner imagery at
 * 5 MiB (a phone photo, not a print file), rider KYC documents at
 * 10 MiB with PDF (scanned licence/ID), return photos at 5 MiB images
 * only (a PDF of a damaged tomato helps nobody).
 */
export const UPLOAD_POLICY: Record<UploadPurpose, UploadPurposePolicy> = {
  store_logo: { audience: 'public', contentTypes: IMAGE_TYPES, maxSizeBytes: 5 * MIB },
  store_banner: { audience: 'public', contentTypes: IMAGE_TYPES, maxSizeBytes: 5 * MIB },
  product_image: { audience: 'public', contentTypes: IMAGE_TYPES, maxSizeBytes: 5 * MIB },
  category_image: { audience: 'public', contentTypes: IMAGE_TYPES, maxSizeBytes: 5 * MIB },
  banner_image: { audience: 'public', contentTypes: IMAGE_TYPES, maxSizeBytes: 5 * MIB },
  rider_document: {
    audience: 'private',
    contentTypes: [...IMAGE_TYPES, 'application/pdf'],
    maxSizeBytes: 10 * MIB,
  },
  return_photo: { audience: 'private', contentTypes: IMAGE_TYPES, maxSizeBytes: 5 * MIB },
};

/** The largest cap any purpose allows; the `size_bytes` CHECK ceiling in 0005. */
export const MAX_UPLOAD_SIZE_BYTES = 10 * MIB;

/**
 * How long a grant stays usable (create -> PUT -> confirm). One hour is
 * generous for a 10 MiB upload on a poor connection and short enough
 * that abandoned grants and their bytes are swept the same day.
 */
export const UPLOAD_TTL_SECONDS = 60 * 60;

export function isPublicPurpose(purpose: UploadPurpose): boolean {
  return UPLOAD_POLICY[purpose].audience === 'public';
}

/** Extension per content type. The key's extension comes from here, never a filename. */
const EXTENSION_BY_CONTENT_TYPE: Record<UploadContentType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

/**
 * A fresh storage key: `<purpose>/<uuid>.<ext>`.
 *
 * Server-generated from the validated purpose and content type only.
 * No user filename ever reaches a key, so there is no traversal, no
 * collision with a chosen name, and no original filename to leak in a
 * public URL. The shape is pinned by the `storage_key` CHECK in 0005.
 */
export function generateStorageKey(
  purpose: UploadPurpose,
  contentType: UploadContentType,
  uuid: string = randomUUID(),
): string {
  return `${purpose}/${uuid}.${EXTENSION_BY_CONTENT_TYPE[contentType]}`;
}

const STORAGE_KEY_SHAPE =
  /^(store_logo|store_banner|product_image|category_image|banner_image|rider_document|return_photo)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(jpg|png|webp|pdf)$/;

/** A parsed storage key, or null when the shape is not one this system mints. */
export interface ParsedStorageKey {
  purpose: UploadPurpose;
  fileName: string;
  extension: string;
}

/**
 * Parses a storage key back into its parts, refusing anything the
 * generator would not have produced (`../`, absolute paths, other
 * extensions, uppercase). Every adapter runs keys through here before
 * touching a filesystem or a bucket, so a hostile key from a URL or a
 * corrupted row cannot become a path.
 */
export function parseStorageKey(key: string): ParsedStorageKey | null {
  const match = STORAGE_KEY_SHAPE.exec(key);
  if (!match) return null;
  const [, purpose, uuid, extension] = match;
  return {
    purpose: purpose as UploadPurpose,
    fileName: `${uuid}.${extension}`,
    extension: extension as string,
  };
}

export function isStorageKey(key: string): boolean {
  return parseStorageKey(key) !== null;
}

/**
 * Validates a declared upload against its purpose policy.
 *
 * Throws `VALIDATION_ERROR` (422) naming the field and rule — the same
 * envelope shape the Zod pipe produces — for a content type the
 * purpose does not accept or a size over its cap. Shape validation
 * (purpose is a known enum, size is a positive integer) is the Zod
 * schema's job; this is the cross-field policy a schema cannot see.
 */
export function assertDeclaredUpload(
  purpose: UploadPurpose,
  contentType: string,
  sizeBytes: number,
): asserts contentType is UploadContentType {
  const policy = UPLOAD_POLICY[purpose];
  if (!(policy.contentTypes as readonly string[]).includes(contentType)) {
    throw Errors.validation([{ field: 'contentType', rule: 'not_allowed_for_purpose' }]);
  }
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    throw Errors.validation([{ field: 'sizeBytes', rule: 'too_small' }]);
  }
  if (sizeBytes > policy.maxSizeBytes) {
    throw Errors.validation([{ field: 'sizeBytes', rule: 'too_big' }]);
  }
}

/**
 * Magic-byte sniffing for confirm: does the object's head match the
 * content type it was declared as?
 *
 * The declared type is a claim; the bytes are the evidence. Without
 * this, a caller could confirm an HTML/SVG payload as `image/png` and
 * the public route would serve it — with our content type, so browsers
 * would mostly not sniff it into script, but "mostly" is not a policy
 * and the stored `image_url` would point at a non-image forever.
 * Signatures: JPEG `FF D8 FF`, PNG the 8-byte magic, WebP
 * `RIFF....WEBP`, PDF `%PDF-`. A head shorter than the signature
 * cannot match, so truncated files fail here too.
 */
export function sniffContentType(head: Buffer, declared: UploadContentType): boolean {
  switch (declared) {
    case 'image/jpeg':
      return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    case 'image/png':
      return (
        head.length >= 8 &&
        head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      );
    case 'image/webp':
      return (
        head.length >= 12 &&
        head.subarray(0, 4).toString('ascii') === 'RIFF' &&
        head.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case 'application/pdf':
      return head.length >= 5 && head.subarray(0, 5).toString('ascii') === '%PDF-';
  }
}

/** Bytes of head confirm reads for sniffing; the longest signature (WebP) needs 12. */
export const SNIFF_PREFIX_BYTES = 16;
