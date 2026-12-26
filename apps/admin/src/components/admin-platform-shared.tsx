'use client';

import { apiBaseUrl, fetchWithSessionRefresh, getApiClient } from '../lib/api';
import { readCsrfToken } from '../lib/auth';
import { resolveImageUrl } from '../lib/default-images';
import { isAcceptableStoreImage, uploadPutTarget } from '../lib/store';
import { Field, secondaryButtonClassName } from './auth-shell';
import { useI18n } from './i18n-provider';

/**
 * Shared platform-screen building blocks (T9.08): the image upload
 * grant flow categories and banners share (grant → PUT bytes →
 * confirm, the T3.02 contract the store/catalog screens already
 * use) and its picker field. Categories attach the confirmed
 * `fileKey`; banners attach the upload id — both come back here.
 */

export interface UploadedPlatformImage {
  uploadId: string;
  fileKey: string;
  publicUrl: string | null;
}

export async function uploadPlatformImage(
  file: File,
  purpose: 'category_image' | 'banner_image',
): Promise<UploadedPlatformImage> {
  const api = getApiClient();
  const grant = await api.operations.createUpload({
    body: {
      purpose,
      contentType: file.type as 'image/jpeg' | 'image/png' | 'image/webp',
      sizeBytes: file.size,
    },
  });
  const target = uploadPutTarget(grant, apiBaseUrl());
  const headers: Record<string, string> = { ...grant.headers };
  if (target.withSession) {
    const csrf = readCsrfToken();
    if (csrf !== null) headers['X-CSRF-Token'] = csrf;
  }
  const put = await fetchWithSessionRefresh(target.url, {
    method: 'PUT',
    headers,
    body: file,
    credentials: target.withSession ? 'include' : 'omit',
  });
  if (!put.ok) {
    const body: unknown = await put.json().catch(() => null);
    throw body ?? new Error(`upload PUT ${put.status}`);
  }
  const confirmed = await api.operations.confirmUpload({ path: { id: grant.uploadId } });
  return {
    uploadId: confirmed.uploadId,
    fileKey: confirmed.fileKey,
    publicUrl: confirmed.publicUrl,
  };
}

export { isAcceptableStoreImage as isAcceptablePlatformImage };

export function PlatformImageField({
  id,
  label,
  help,
  preview,
  uploading,
  error,
  removable,
  onPick,
  onRemove,
}: {
  id: string;
  label: string;
  help?: string;
  preview: string | null;
  uploading: boolean;
  error: string | null;
  /** Banners may replace but never clear the image. */
  removable: boolean;
  onPick: (file: File) => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  return (
    <Field id={id} label={label} hint={help} error={error}>
      <div className="flex flex-wrap items-center gap-3 rounded-[14px] bg-brand-cream p-3">
        {preview !== null ? (
          // Plain img: uploaded image on an unknown host (preview or API URL).
          <img
            src={resolveImageUrl(preview) ?? undefined}
            alt={label}
            className="h-16 w-24 shrink-0 rounded-[10px] border border-line object-cover"
          />
        ) : null}
        <input
          id={id}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={uploading}
          aria-invalid={error !== null}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file !== undefined) onPick(file);
          }}
          className="min-w-0 max-w-full text-sm text-ink file:mr-3 file:min-h-10 file:rounded-lg file:border file:border-line file:bg-white file:px-3 file:py-2 file:text-sm file:font-semibold hover:file:bg-brand-50"
        />
        <label className={`${secondaryButtonClassName} cursor-pointer`}>
          {t('console.defaultImages.takePhoto')}
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            disabled={uploading}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file !== undefined) onPick(file);
            }}
          />
        </label>
        {preview !== null && removable ? (
          <button type="button" onClick={onRemove} className={secondaryButtonClassName}>
            {t('console.platform.common.imageRemove')}
          </button>
        ) : null}
      </div>
      {uploading ? (
        <p role="status" className="text-xs text-ink-muted">
          {t('console.platform.common.imageUploading')}
        </p>
      ) : null}
    </Field>
  );
}
