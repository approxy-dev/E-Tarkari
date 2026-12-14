import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { Injectable, Logger } from '@nestjs/common';
// Value import: injected class, decorator metadata (ADR 0002).
import { AppConfig } from '../config/config.module.js';
import { Errors } from '../common/errors/app-error.js';
import { presignUrl, signRequestHeaders, type SigV4Credentials } from './sigv4.js';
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
 * The S3-compatible storage adapter (T11.04), behind the T3.02 port.
 *
 * Signing is hand-rolled SigV4 (`sigv4.ts`, pinned to the AWS
 * documentation vectors) instead of the AWS SDK: the SDK is not in
 * the dependency tree and five operations do not justify its
 * transitive weight in the API image. Proven live against MinIO;
 * S3/R2/B2 speak the same protocol. Operator setup (buckets,
 * policies, CORS, lifecycle, CDN) is docs/runbooks/storage.md.
 *
 * Layout: private purposes always land in `S3_BUCKET`; public
 * purposes land in `S3_PUBLIC_BUCKET` when configured, else in
 * `S3_BUCKET` under their purpose prefixes, where the bucket policy
 * must grant public read on those prefixes only. The key itself
 * (`<purpose>/<uuid>.<ext>`) is identical in both layouts, so
 * flipping the split later is a copy, not a rename.
 *
 * Flows:
 *   - Upload: presigned PUT binding `content-type` and
 *     `content-length` into the signature, expiring with the grant.
 *     A client cannot upload a different type or size than declared,
 *     and confirm still verifies size + magic bytes server-side.
 *   - Confirm/cleanup/download: header-signed HEAD / ranged GET /
 *     GET / DELETE from the API. Bytes for the authenticated
 *     download and the public route stream through the API exactly
 *     as with the local adapter; only the presigned paths bypass it.
 *   - Private download: presigned GET, TTL capped at
 *     {@link SIGNED_DOWNLOAD_MAX_TTL_SECONDS} here as in the local
 *     adapter. The minting actor cannot be bound into an S3
 *     signature; the audit row at mint time (admin-riders) is the
 *     record, and the fetch itself is unaudited — a documented
 *     difference from the local adapter, whose signed route audits
 *     each fetch. The URL is a bearer capability: never logged.
 *
 * Errors fail loud: a provider 404/NoSuchKey at stat/read is the
 * port's `null` (confirm answers `not_uploaded`), a missing object
 * at delete is success (idempotent cleanup), and everything else —
 * 403, 5xx, timeout, DNS — is an INTERNAL_ERROR naming the operation
 * and provider status/code, never the key, URL or credentials.
 */

const REQUEST_TIMEOUT_MS = 15_000;
/** Presigned PUTs may not outlive a grant; SigV4 itself caps at 7 days. */
const MAX_PRESIGN_SECONDS = 7 * 24 * 60 * 60;

interface S3Settings {
  endpoint: URL;
  credentials: SigV4Credentials;
  privateBucket: string;
  publicBucket: string | null;
  forcePathStyle: boolean;
}

@Injectable()
export class S3StorageAdapter implements StoragePort {
  readonly name = 's3' as const;
  private readonly logger = new Logger('S3Storage');
  private readonly settings: S3Settings | null;

  constructor(private readonly config: AppConfig) {
    // The schema requires the full S3_* set when STORAGE_PROVIDER=s3,
    // but this adapter is constructed unconditionally (the module
    // builds both and picks one), so a local-provider process holds
    // an inert instance. Settings resolve once, here; a selected s3
    // adapter with incomplete config is a boot bug and says so.
    const { S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = config;
    if (S3_ENDPOINT && S3_REGION && S3_BUCKET && S3_ACCESS_KEY_ID && S3_SECRET_ACCESS_KEY) {
      this.settings = {
        endpoint: new URL(S3_ENDPOINT),
        credentials: {
          accessKeyId: S3_ACCESS_KEY_ID,
          secretAccessKey: S3_SECRET_ACCESS_KEY,
          region: S3_REGION,
        },
        privateBucket: S3_BUCKET,
        publicBucket: config.S3_PUBLIC_BUCKET ?? null,
        forcePathStyle: config.S3_FORCE_PATH_STYLE,
      };
    } else if (config.STORAGE_PROVIDER === 's3') {
      throw Errors.internal(
        'STORAGE_PROVIDER=s3 but the S3_* configuration is incomplete; ' +
          'the env schema should have refused this boot',
      );
    } else {
      this.settings = null;
    }
  }

  /** Endpoint host + bucket names for the boot log. No credentials, ever. */
  describe(): string {
    const settings = this.requireSettings();
    const buckets = settings.publicBucket
      ? `private=${settings.privateBucket} public=${settings.publicBucket}`
      : `bucket=${settings.privateBucket} (single-bucket layout)`;
    return `${settings.endpoint.host} ${buckets} style=${settings.forcePathStyle ? 'path' : 'virtual-host'}`;
  }

  async createUploadTarget(input: {
    uploadId: string;
    storageKey: string;
    contentType: UploadContentType;
    sizeBytes: number;
    expiresAt: Date;
  }): Promise<UploadTarget> {
    const parsed = this.requireKey(input.storageKey);
    const expiresInSeconds = Math.floor((input.expiresAt.getTime() - Date.now()) / 1000);
    if (expiresInSeconds <= 0 || expiresInSeconds > MAX_PRESIGN_SECONDS) {
      throw Errors.validation([{ field: 'expiresAt', rule: 'upload_url_ttl' }]);
    }
    const uploadUrl = presignUrl({
      method: 'PUT',
      url: this.objectUrl(parsed.purpose, input.storageKey),
      credentials: this.requireSettings().credentials,
      expiresInSeconds,
      // Bound into the signature: the provider 403s any PUT whose
      // Content-Type/Content-Length differ from the grant. The
      // unconfirmed tag is bound the same way, so every uploaded
      // object starts life lifecycle-expirable and only confirm's
      // retag (markObjectConfirmed) exempts it.
      signedHeaders: {
        'content-type': input.contentType,
        'content-length': String(input.sizeBytes),
        'x-amz-tagging': 'etarkari-state=unconfirmed',
      },
    });
    return {
      uploadUrl,
      method: 'PUT',
      headers: {
        'Content-Type': input.contentType,
        'Content-Length': String(input.sizeBytes),
        'x-amz-tagging': 'etarkari-state=unconfirmed',
      },
    };
  }

  async receiveUpload(): Promise<{ sizeBytes: number }> {
    // Bytes go straight to the bucket under the presigned PUT; this
    // route has nothing to receive. A client that PUTs here anyway
    // gets a validation answer naming the direct-to-storage flow.
    throw Errors.validation([{ field: 'uploadUrl', rule: 'direct_to_storage' }]);
  }

  async statObject(storageKey: string): Promise<StoredObjectStat | null> {
    const parsed = this.requireKey(storageKey);
    const response = await this.signedFetch('HEAD', parsed.purpose, storageKey);
    // HEAD 404 is ambiguous (missing key vs missing bucket — no
    // body to tell them apart) and reads as absent; the confirm
    // path's ranged GET then surfaces the provider code loudly.
    if (response.status === 404) return null;
    await this.assertOk(response, 'HEAD');
    const sizeBytes = Number(response.headers.get('content-length'));
    if (!Number.isInteger(sizeBytes) || sizeBytes < 0) {
      throw Errors.internal('S3 HEAD answered without a usable Content-Length');
    }
    return { sizeBytes };
  }

  async readPrefix(storageKey: string, bytes: number): Promise<Buffer | null> {
    const parsed = this.requireKey(storageKey);
    const response = await this.signedFetch('GET', parsed.purpose, storageKey, {
      headers: { range: `bytes=0-${bytes - 1}` },
    });
    if (response.status === 404) return null;
    // 200 (range ignored) is acceptable: slice locally. The object is
    // at most 10 MiB and confirm is not a hot path, but a provider
    // that ignores Range must not break magic-byte verification.
    await this.assertOk(response, 'GET (prefix)');
    const body = Buffer.from(await response.arrayBuffer());
    return body.subarray(0, bytes);
  }

  async openReadStream(storageKey: string): Promise<StoredObjectStream | null> {
    const parsed = this.requireKey(storageKey);
    const response = await this.signedFetch('GET', parsed.purpose, storageKey);
    if (response.status === 404) return null;
    await this.assertOk(response, 'GET');
    if (!response.body) throw Errors.internal('S3 GET answered without a body');
    const sizeBytes = Number(response.headers.get('content-length'));
    return {
      stream: Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]),
      sizeBytes: Number.isInteger(sizeBytes) && sizeBytes >= 0 ? sizeBytes : 0,
    };
  }

  async deleteObject(storageKey: string): Promise<void> {
    const parsed = this.requireKey(storageKey);
    const response = await this.signedFetch('DELETE', parsed.purpose, storageKey);
    // S3 DELETE is idempotent (204 even when absent); some
    // S3-compatibles answer 404 instead. Both are success here —
    // the cleanup job's contract is "gone", not "was present".
    if (response.status === 404) return;
    await this.assertOk(response, 'DELETE');
  }

  async markObjectConfirmed(storageKey: string): Promise<void> {
    const parsed = this.requireKey(storageKey);
    const body =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<Tagging><TagSet><Tag><Key>etarkari-state</Key><Value>confirmed</Value></Tag>' +
      '</TagSet></Tagging>';
    const response = await this.signedFetch('PUT', parsed.purpose, storageKey, {
      query: { tagging: '' },
      body,
      headers: {
        'content-type': 'application/xml',
        // PutObjectTagging requires Content-MD5 on S3 and MinIO.
        'content-md5': createHash('md5').update(body).digest('base64'),
      },
      payloadHash: createHash('sha256').update(body).digest('hex'),
    });
    await this.assertOk(response, 'PUT (tagging)');
  }

  publicUrl(storageKey: string, purpose: UploadPurpose): string | null {
    if (!isPublicPurpose(purpose)) return null;
    if (!parseStorageKey(storageKey)) return null;
    const base = this.config.S3_PUBLIC_BASE_URL;
    if (!base) return null;
    return `${base.replace(/\/+$/, '')}/${storageKey}`;
  }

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
    const url = presignUrl({
      method: 'GET',
      url: this.objectUrl(input.purpose, input.storageKey),
      credentials: this.requireSettings().credentials,
      expiresInSeconds: expiresUnix - nowUnix,
    });
    return { url, expiresAt: new Date(expiresUnix * 1000) };
  }

  async verifySignedDownload(): Promise<boolean> {
    // S3 presigned URLs point at the bucket, not at this API: the
    // signed route has nothing to verify and the provider enforces
    // expiry/signature itself (403 after expiry). Answering false
    // keeps the route's one-404 shape if it is ever hit under s3,
    // instead of the stub's 501 leaking adapter internals.
    return false;
  }

  /** Bucket for a purpose: public split when configured, else the one bucket. */
  private bucketFor(purpose: UploadPurpose): string {
    const settings = this.requireSettings();
    return isPublicPurpose(purpose) && settings.publicBucket
      ? settings.publicBucket
      : settings.privateBucket;
  }

  /**
   * Absolute object URL in the configured addressing style.
   * Virtual-host puts the bucket in the hostname
   * (`<bucket>.<endpoint-host>`); path style keeps the endpoint host
   * and prefixes `/<bucket>`. An endpoint path prefix (a reverse
   * proxy mount) is preserved in both styles.
   */
  private objectUrl(purpose: UploadPurpose, storageKey: string): URL {
    const settings = this.requireSettings();
    const bucket = this.bucketFor(purpose);
    const prefix = settings.endpoint.pathname.replace(/\/+$/, '');
    const url = new URL(settings.endpoint.toString());
    if (settings.forcePathStyle) {
      url.pathname = `${prefix}/${bucket}/${storageKey}`;
    } else {
      url.hostname = `${bucket}.${settings.endpoint.hostname}`;
      url.pathname = `${prefix}/${storageKey}`;
    }
    url.search = '';
    return url;
  }

  private async signedFetch(
    method: string,
    purpose: UploadPurpose,
    storageKey: string,
    options: {
      headers?: Record<string, string>;
      query?: Record<string, string>;
      body?: string;
      payloadHash?: string;
    } = {},
  ): Promise<Response> {
    const settings = this.requireSettings();
    const url = this.objectUrl(purpose, storageKey);
    if (options.query) {
      for (const [name, value] of Object.entries(options.query)) {
        url.searchParams.set(name, value);
      }
    }
    const signed = signRequestHeaders({
      method,
      url,
      credentials: settings.credentials,
      headers: options.headers ?? {},
      query: options.query,
      payloadHash: options.payloadHash,
    });
    try {
      return await fetch(url, {
        method,
        headers: signed,
        body: options.body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        redirect: 'manual',
      });
    } catch (error) {
      // Network failure: name the operation and host only. The error
      // object can carry the full URL (with key) in its cause chain,
      // so it is not attached verbatim.
      const reason = error instanceof Error ? error.name : 'unknown';
      this.logger.error(`S3 ${method} to ${settings.endpoint.host} failed: ${reason}`);
      throw Errors.internal(`object storage ${method} failed (${reason})`);
    }
  }

  /** Non-2xx (other than the caller's handled 404) is an operator problem. */
  private async assertOk(response: Response, operation: string): Promise<void> {
    if (response.ok) return;
    // Provider error bodies are XML with a <Code>; surface the code
    // (NoSuchBucket, AccessDenied, …) because that is what an
    // operator acts on. The body can echo the key, so only the code
    // is extracted, never the body.
    const body = await response.text().catch(() => '');
    const code = /<Code>([^<]+)<\/Code>/.exec(body)?.[1] ?? 'no provider code';
    this.logger.error(`S3 ${operation} answered ${response.status} (${code})`);
    throw Errors.internal(`object storage ${operation} failed: ${response.status} ${code}`);
  }

  private requireSettings(): S3Settings {
    if (!this.settings) {
      throw Errors.internal('S3 storage adapter used without S3_* configuration');
    }
    return this.settings;
  }

  /** Malformed keys are the one 404, exactly as in the local adapter. */
  private requireKey(storageKey: string): { purpose: UploadPurpose } {
    const parsed = parseStorageKey(storageKey);
    if (!parsed) throw Errors.notFound('upload');
    return parsed;
  }
}
