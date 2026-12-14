import { uploadPutTarget, type UploadGrant } from './orders';
import type { UploadablePhoto } from './photo-picker';

/**
 * One return photo through the upload flow: grant → PUT the raw
 * bytes to the grant URL → confirm. Grant and confirm are typed
 * operations; the byte PUT is a direct fetch because the typed
 * client is JSON-only (same split as web T8.06).
 *
 * Session rule (orders.ts `uploadPutTarget`): the bearer token
 * rides only when the target is the API itself (local adapter);
 * a presigned S3 URL is signed as-is and an Authorization header
 * would break the signature. Photo URIs and tokens are never
 * logged. The app wiring (typed operations + fetch byte PUT)
 * lives in orders-ui.tsx so this module stays pure/testable.
 */

export interface ReturnPhotoUploadDeps {
  createUpload: (body: {
    purpose: 'return_photo';
    contentType: UploadablePhoto['type'];
    sizeBytes: number;
  }) => Promise<UploadGrant>;
  confirmUpload: (uploadId: string) => Promise<{ uploadId: string }>;
  /** Reads the picked bytes and PUTs them; rejects on non-2xx. */
  putBytes: (input: {
    url: string;
    headers: Record<string, string>;
    photoUri: string;
  }) => Promise<void>;
  apiBaseUrl: string;
  getAccessToken: () => string | null;
}

export async function uploadReturnPhotoWith(
  photo: UploadablePhoto,
  deps: ReturnPhotoUploadDeps,
): Promise<string> {
  const grant = await deps.createUpload({
    purpose: 'return_photo',
    contentType: photo.type,
    sizeBytes: photo.size,
  });
  const target = uploadPutTarget(grant, deps.apiBaseUrl);
  const headers: Record<string, string> = { ...grant.headers };
  if (target.withSession) {
    const token = deps.getAccessToken();
    if (token !== null) headers.Authorization = `Bearer ${token}`;
  }
  await deps.putBytes({ url: target.url, headers, photoUri: photo.uri });
  const confirmed = await deps.confirmUpload(grant.uploadId);
  return confirmed.uploadId;
}
