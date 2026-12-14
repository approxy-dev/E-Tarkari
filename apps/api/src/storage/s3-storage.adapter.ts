import { Injectable } from '@nestjs/common';
// Value import: injected class, decorator metadata (ADR 0002).
import { AppConfig } from '../config/config.module.js';
import { Errors } from '../common/errors/app-error.js';
import type {
  SignedDownloadUrl,
  StoragePort,
  StoredObjectStat,
  StoredObjectStream,
  UploadTarget,
} from './storage.port.js';
import { isPublicPurpose, parseStorageKey, type UploadPurpose } from './upload-policy.js';

/**
 * The S3-compatible adapter, unimplemented on purpose (T3.02; goes
 * live at T11.04) — the SMS adapter pattern.
 *
 * Config validation already requires the full S3_* set before this
 * adapter can even be selected, and refuses the local adapter in
 * production/staging. What remains is implementation work only a human
 * with the provider account can unblock, listed in
 * {@link S3_REQUIREMENTS}: no endpoint, signing scheme or bucket
 * policy is invented here, because a guessed one sends KYC documents
 * to a host nobody in this project controls.
 *
 * Every bucket-touching operation throws `NOT_IMPLEMENTED` (501)
 * naming the requirements. The one exception is `publicUrl`: when the
 * operator has configured S3_PUBLIC_BASE_URL, joining it with a
 * validated public-purpose key invents nothing, so confirmed public
 * files keep resolving if config flips before the adapter lands.
 */
export const S3_REQUIREMENTS = [
  'S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY from the provider account (config already refuses STORAGE_PROVIDER=s3 without them)',
  'whether public and private purposes share one bucket under purpose prefixes or use separate buckets, and the bucket policy that keeps private prefixes unreadable',
  'presigned PUT/GET signing (SigV4) with the upload window as the PUT TTL and a short TTL for private downloads',
  'S3_PUBLIC_BASE_URL (CDN or public bucket path) if public images are to resolve without the API',
  'lifecycle rules that delete unconfirmed objects after the upload window, as the backstop to the upload-cleanup job',
  'the provider error codes, so a missing object at confirm is distinguishable from an outage',
] as const;

@Injectable()
export class S3StorageAdapter implements StoragePort {
  readonly name = 's3' as const;

  constructor(private readonly config: AppConfig) {}

  async createUploadTarget(): Promise<UploadTarget> {
    throw this.notImplemented();
  }

  async receiveUpload(): Promise<{ sizeBytes: number }> {
    throw this.notImplemented();
  }

  async statObject(): Promise<StoredObjectStat | null> {
    throw this.notImplemented();
  }

  async readPrefix(): Promise<Buffer | null> {
    throw this.notImplemented();
  }

  async openReadStream(): Promise<StoredObjectStream | null> {
    throw this.notImplemented();
  }

  async deleteObject(): Promise<void> {
    throw this.notImplemented();
  }

  async createSignedDownloadUrl(): Promise<SignedDownloadUrl> {
    throw this.notImplemented();
  }

  async verifySignedDownload(): Promise<boolean> {
    throw this.notImplemented();
  }

  publicUrl(storageKey: string, purpose: UploadPurpose): string | null {
    if (!isPublicPurpose(purpose)) return null;
    if (!parseStorageKey(storageKey)) return null;
    const base = this.config.S3_PUBLIC_BASE_URL;
    if (!base) return null;
    return `${base.replace(/\/+$/, '')}/${storageKey}`;
  }

  private notImplemented(): Error {
    const missing = S3_REQUIREMENTS.map((line) => `  - ${line}`).join('\n');
    return Errors.notImplemented(
      `The S3-compatible storage adapter is not implemented. A human must supply:\n${missing}\n` +
        'Then implement src/storage/s3-storage.adapter.ts (roadmap T11.04). Do not invent an ' +
        'endpoint or bucket policy: a wrong one sends private documents to a host nobody controls.',
    );
  }
}
