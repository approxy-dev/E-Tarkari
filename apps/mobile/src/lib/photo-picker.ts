import type { ReturnPhotoType } from './orders';

/**
 * Return-photo picking (T10.04): the seam behind the return
 * form's photo attachment.
 *
 * `expo-image-picker` is not installed yet and cannot be added in
 * this environment (pnpm install EPERM; exact version and config
 * in docs/phase10-notes.md §4). Like push (T10.02) and location
 * (T10.03), the real implementation
 * (`expo-photo-picker.ts`) loads the module with a guarded
 * `require` and activates unchanged when the package lands; until
 * then it reports `unavailable` and the return form says so
 * honestly — a return can still be sent without photos, which the
 * API allows (`photoUploadIds` is optional).
 *
 * Camera/photo permissions are scoped to this flow: they are
 * requested only from the return form's explicit "add photo" /
 * "take photo" taps, never at launch or login, and the recorded
 * plugin config asks for nothing broader.
 */

/** One picked photo, as the upload grant needs it described. */
export interface PickedPhoto {
  /** Local file URI the bytes are read from (never logged). */
  uri: string;
  /** MIME type the picker reported, or null when it did not. */
  type: string | null;
  /** Exact byte size the picker reported, or null when unknown. */
  size: number | null;
  /** Display name for the form list; may be null. */
  fileName: string | null;
}

export type PhotoPickOutcome =
  | { kind: 'picked'; photos: PickedPhoto[] }
  | { kind: 'cancelled' }
  | { kind: 'permission-denied' }
  | { kind: 'unavailable'; reason: 'module-missing' | 'provider-error' };

/**
 * The picker seam. Implementations must never fabricate a photo:
 * every failure is a value the form renders beside the honest
 * "send without photos" path, not an exception.
 */
export interface PhotoPicker {
  /** True when picking can work in this build (package present). */
  readonly available: boolean;
  /** Library pick, up to `maxCount` images. Asks permission first. */
  pickFromLibrary(maxCount: number): Promise<PhotoPickOutcome>;
  /** Camera capture of one image. Asks permission first. */
  takePhoto(): Promise<PhotoPickOutcome>;
}

/** A picked photo that passed `judgeReturnPhotos`, ready to upload. */
export interface UploadablePhoto extends PickedPhoto {
  type: ReturnPhotoType;
  size: number;
}

/**
 * Stable signature for upload dedupe: a retry after a failed
 * claim reuses the confirmed upload instead of orphaning a
 * duplicate (web's file-signature rule).
 */
export function photoSignature(photo: PickedPhoto): string {
  return `${photo.uri}:${photo.size ?? ''}:${photo.type ?? ''}`;
}
