import { createHash, createHmac } from 'node:crypto';

/**
 * AWS Signature Version 4 signing for S3-compatible object storage
 * (T11.04), implemented directly on `node:crypto`.
 *
 * Why not the AWS SDK: it is not in the dependency tree, and adding
 * `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` for five
 * operations (presigned PUT/GET, HEAD, ranged GET, DELETE) would pull
 * a large transitive tree into the API image. SigV4 is a small,
 * fully specified algorithm (AWS documents every step and publishes
 * test vectors); the signer below is pinned to those vectors in
 * `sigv4.test.ts` and proven live against a real MinIO server, so
 * the hand-rolled risk is bounded by evidence, not by hope.
 *
 * Two shapes are produced:
 *   - presigned URLs (query-string auth) for client PUT uploads and
 *     private-document GET downloads — the signature travels in the
 *     URL, which is therefore a bearer capability and must never be
 *     logged (the logger strips query strings; callers must not log
 *     the URL itself);
 *   - `Authorization`-header signing for server-to-server calls
 *     (HEAD / ranged GET / DELETE at confirm and cleanup).
 *
 * Payloads are always `UNSIGNED-PAYLOAD`: presigned PUT bodies are
 * unknown at mint time, and the server-side calls carry no body.
 * S3, MinIO, Cloudflare R2 and Backblaze B2 all accept it.
 */

export interface SigV4Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  /** S3 is the only service this signer is used for. */
  service?: string;
}

/** SHA-256 hex of the empty string; the payload hash of bodyless calls. */
export const EMPTY_PAYLOAD_SHA256 =
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

export const UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD';

/**
 * RFC 3986 URI encoding as SigV4 requires: unreserved characters
 * (`A-Z a-z 0-9 - _ . ~`) pass through, everything else is `%XX`
 * with uppercase hex. `encodeURIComponent` leaves `!'()*` unescaped,
 * which SigV4 forbids, so they are encoded here explicitly.
 */
export function uriEncode(value: string, encodeSlash = true): string {
  let encoded = encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`,
  );
  if (!encodeSlash) encoded = encoded.replace(/%2F/g, '/');
  return encoded;
}

/** `20261214T152109Z` — the SigV4 timestamp shape (UTC, no separators). */
export function formatAmzDate(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

/** `20261214` — the credential-scope date stamp. */
export function formatDateStamp(date: Date): string {
  return formatAmzDate(date).slice(0, 8);
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac('sha256', key).update(value, 'utf8').digest();
}

/** The derived signing key: HMAC chain over date/region/service. */
export function deriveSigningKey(credentials: SigV4Credentials, dateStamp: string): Buffer {
  const service = credentials.service ?? 's3';
  const kDate = hmac(`AWS4${credentials.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, credentials.region);
  const kService = hmac(kRegion, service);
  return hmac(kService, 'aws4_request');
}

export interface CanonicalRequestInput {
  method: string;
  /** Decoded absolute path, e.g. `/bucket/product_image/<uuid>.jpg`. */
  path: string;
  /** Query parameters (decoded), excluding the signature itself. */
  query: Record<string, string>;
  /** Headers to sign; names are lowercased, values trimmed/collapsed. */
  headers: Record<string, string>;
  payloadHash: string;
}

export interface CanonicalRequest {
  canonicalRequest: string;
  signedHeaders: string;
}

/**
 * Builds the SigV4 canonical request. Exported so tests can pin the
 * exact bytes against the AWS documentation vectors — a signing bug
 * that only shows up as a provider 403 is debuggable from here.
 */
export function buildCanonicalRequest(input: CanonicalRequestInput): CanonicalRequest {
  const canonicalUri = input.path
    .split('/')
    .map((segment) => uriEncode(segment))
    .join('/');
  const canonicalQuery = Object.keys(input.query)
    .sort()
    .map((name) => `${uriEncode(name)}=${uriEncode(input.query[name] as string)}`)
    .join('&');
  const headerEntries = Object.entries(input.headers)
    .map(([name, value]) => [name.toLowerCase(), value.trim().replace(/\s+/g, ' ')] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const canonicalHeaders = headerEntries.map(([name, value]) => `${name}:${value}\n`).join('');
  const signedHeaders = headerEntries.map(([name]) => name).join(';');
  return {
    canonicalRequest: [
      input.method.toUpperCase(),
      canonicalUri,
      canonicalQuery,
      canonicalHeaders,
      signedHeaders,
      input.payloadHash,
    ].join('\n'),
    signedHeaders,
  };
}

function credentialScope(credentials: SigV4Credentials, dateStamp: string): string {
  return `${dateStamp}/${credentials.region}/${credentials.service ?? 's3'}/aws4_request`;
}

/**
 * The signature over a canonical request. Exported so the fake-S3
 * contract tests can verify presented signatures the way a provider
 * does — recomputing from the received request — instead of trusting
 * the minting code to check itself.
 */
export function computeSignature(
  credentials: SigV4Credentials,
  amzDate: string,
  canonicalRequest: string,
): string {
  const dateStamp = amzDate.slice(0, 8);
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope(credentials, dateStamp),
    sha256Hex(canonicalRequest),
  ].join('\n');
  return createHmac('sha256', deriveSigningKey(credentials, dateStamp))
    .update(stringToSign, 'utf8')
    .digest('hex');
}

export interface PresignInput {
  method: 'GET' | 'PUT';
  /** Absolute URL of the object, without query string. */
  url: URL;
  credentials: SigV4Credentials;
  expiresInSeconds: number;
  /**
   * Extra headers bound into the signature (e.g. `content-type` and
   * `content-length` for uploads). The client must send them
   * verbatim or the provider answers 403 — that binding is the point:
   * a grant minted for one type/size cannot upload another.
   */
  signedHeaders?: Record<string, string>;
  /** Injectable clock for tests; defaults to now. */
  now?: Date;
}

/**
 * Mints a presigned URL. `host` is always signed; any
 * `signedHeaders` join it. The returned URL is a bearer capability:
 * never log it, never audit it.
 */
export function presignUrl(input: PresignInput): string {
  const now = input.now ?? new Date();
  const amzDate = formatAmzDate(now);
  const dateStamp = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    host: input.url.host,
    ...lowercaseKeys(input.signedHeaders ?? {}),
  };
  const signedHeaderNames = Object.keys(headers).sort().join(';');
  const query: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${input.credentials.accessKeyId}/${credentialScope(input.credentials, dateStamp)}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(input.expiresInSeconds),
    'X-Amz-SignedHeaders': signedHeaderNames,
  };
  const { canonicalRequest } = buildCanonicalRequest({
    method: input.method,
    path: decodePath(input.url.pathname),
    query,
    headers,
    payloadHash: UNSIGNED_PAYLOAD,
  });
  const signature = computeSignature(input.credentials, amzDate, canonicalRequest);
  const queryString = Object.keys(query)
    .sort()
    .map((name) => `${uriEncode(name)}=${uriEncode(query[name] as string)}`)
    .concat(`X-Amz-Signature=${signature}`)
    .join('&');
  return `${input.url.origin}${input.url.pathname}?${queryString}`;
}

export interface SignRequestInput {
  method: string;
  url: URL;
  credentials: SigV4Credentials;
  /** Headers to sign besides `host` and `x-amz-date` (e.g. `range`). */
  headers?: Record<string, string>;
  /**
   * Payload hash sent as `x-amz-content-sha256`. Defaults to
   * `UNSIGNED-PAYLOAD` (our calls carry no body); the AWS
   * documentation vector uses the empty-string hash, so tests pass
   * {@link EMPTY_PAYLOAD_SHA256} to reproduce it exactly.
   */
  payloadHash?: string;
  /** Query parameters to sign (e.g. `{ tagging: '' }` for PutObjectTagging). */
  query?: Record<string, string>;
  /** Injectable clock for tests; defaults to now. */
  now?: Date;
}

/**
 * Signs a server-to-server request, returning the headers to send
 * (`Authorization`, `x-amz-date`, `x-amz-content-sha256`, plus any
 * caller headers). The secret never leaves this function; the
 * signature is safe to send but pointless to log.
 */
export function signRequestHeaders(input: SignRequestInput): Record<string, string> {
  const now = input.now ?? new Date();
  const amzDate = formatAmzDate(now);
  const dateStamp = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    host: input.url.host,
    'x-amz-content-sha256': input.payloadHash ?? UNSIGNED_PAYLOAD,
    'x-amz-date': amzDate,
    ...lowercaseKeys(input.headers ?? {}),
  };
  const { canonicalRequest, signedHeaders } = buildCanonicalRequest({
    method: input.method,
    path: decodePath(input.url.pathname),
    query: input.query ?? {},
    headers,
    payloadHash: input.payloadHash ?? UNSIGNED_PAYLOAD,
  });
  const signature = computeSignature(input.credentials, amzDate, canonicalRequest);
  const authorization =
    `AWS4-HMAC-SHA256 Credential=${input.credentials.accessKeyId}/` +
    `${credentialScope(input.credentials, dateStamp)}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const { host: _host, ...sendable } = headers;
  return { ...sendable, authorization };
}

function lowercaseKeys(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
  );
}

/**
 * URL pathnames arrive percent-encoded; the canonical request encodes
 * each segment itself, so decode first or `%2F`-style double-encoding
 * breaks the signature. Our keys are plain ASCII, but bucket names
 * and endpoint prefixes are operator-supplied.
 */
function decodePath(pathname: string): string {
  return pathname
    .split('/')
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join('/');
}
