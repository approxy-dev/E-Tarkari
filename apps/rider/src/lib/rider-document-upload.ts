import { uploadPutTarget, type UploadGrant } from './orders';
import type { PickedPhoto } from './photo-picker';
import type { RiderDocType, RiderDocumentContentType, RiderProfile } from './rider';

/**
 * One KYC document through the private upload flow (T10.06):
 * grant (`purpose: 'rider_document'`) → PUT the raw bytes to the
 * grant URL → confirm → attach by upload id. Grant, confirm and
 * attach are typed operations; the byte PUT is a direct fetch
 * because the typed client is JSON-only (the return-photo split,
 * T10.04).
 *
 * Privacy rules that travel with this flow:
 *   - documents are private: no public URL exists, the grant URL
 *     is a short-lived capability and is never logged, persisted
 *     or shown; the profile answers status + upload id only.
 *   - the bearer <redacted> rides the PUT only when the target is the
 *     API itself (local adapter); a presigned S3 URL is signed
 *     as-is and an Authorization header would break the signature
 *     (`uploadPutTarget`, orders.ts).
 *   - attaching replaces any document of the same docType and
 *     resets its review status (and, on a non-pending profile,
 *     the whole KYC) — the attach answer is the whole profile so
 *     the reset is visible immediately. There is no detach
 *     endpoint: a staged-but-unuploaded pick can be removed in
 *     the form, an attached document can only be replaced.
 *
 * The app wiring (typed operations + fetch byte PUT) lives in
 * rider-ui.tsx so this module stays pure/testable. Stage
 * callbacks drive the per-document progress label.
 */

export type DocumentUploadStage = 'grant' | 'upload' | 'confirm' | 'attach';

export interface RiderDocumentUploadDeps<TAttach = RiderProfile> {
  createUpload: (body: {
    purpose: 'rider_document';
    contentType: RiderDocumentContentType;
    sizeBytes: number;
  }) => Promise<UploadGrant>;
  confirmUpload: (uploadId: string) => Promise<{ uploadId: string }>;
  attachDocument: (docType: RiderDocType, uploadId: string) => Promise<TAttach>;
  /** Reads the picked bytes and PUTs them; rejects on non-2xx. */
  putBytes: (input: {
    url: string;
    headers: Record<string, string>;
    photoUri: string;
  }) => Promise<void>;
  apiBaseUrl: string;
  getAccessToken: () => string | null;
  onStage?: (stage: DocumentUploadStage) => void;
}

export interface UploadableDocument extends PickedPhoto {
  type: RiderDocumentContentType;
  size: number;
}

export async function uploadRiderDocumentWith<TAttach = RiderProfile>(
  docType: RiderDocType,
  document: UploadableDocument,
  deps: RiderDocumentUploadDeps<TAttach>,
): Promise<TAttach> {
  deps.onStage?.('grant');
  const grant = await deps.createUpload({
    purpose: 'rider_document',
    contentType: document.type,
    sizeBytes: document.size,
  });
  const target = uploadPutTarget(grant, deps.apiBaseUrl);
  const headers: Record<string, string> = { ...grant.headers };
  if (target.withSession) {
    const token = deps.getAccessToken();
    if (token !== null) headers.Authorization = `Bearer ${token}`;
  }
  deps.onStage?.('upload');
  await deps.putBytes({ url: target.url, headers, photoUri: document.uri });
  deps.onStage?.('confirm');
  const confirmed = await deps.confirmUpload(grant.uploadId);
  deps.onStage?.('attach');
  return deps.attachDocument(docType, confirmed.uploadId);
}
