import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../config/config.module.js';
import { S3StorageAdapter } from './s3-storage.adapter.js';
import { buildCanonicalRequest, computeSignature, UNSIGNED_PAYLOAD } from './sigv4.js';
import { generateStorageKey } from './upload-policy.js';

/**
 * The S3 adapter against an in-process fake S3 (T11.04). The fake is
 * not a mock of the adapter: it verifies SigV4 signatures the way a
 * provider does — recomputing from the received method/path/query/
 * headers — enforces presign expiry, binds signed content-type/
 * length, and answers S3-shaped XML errors. What it cannot prove
 * (a real provider's quirks) is proven live against MinIO and
 * recorded in docs/phase11-notes.md §4; what it proves here runs in
 * CI with no credentials and no network.
 */

const ACCESS_KEY = 'test-access-key';
const SECRET_KEY = 'test-secret-key-not-a-real-credential';
const REGION = 'test-region-1';
const PRIVATE_BUCKET = 'etarkari-private';
const PUBLIC_BUCKET = 'etarkari-public';

interface StoredObject {
  bytes: Buffer;
  contentType: string;
  tags: string | null;
}

class FakeS3 {
  readonly objects = new Map<string, StoredObject>();
  private server: Server | null = null;
  endpoint = '';

  constructor(private readonly buckets: Set<string>) {}

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      void this.handle(req, res);
    });
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    const { port } = this.server.address() as AddressInfo;
    this.endpoint = `http://127.0.0.1:${port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server?.close(() => resolve()));
  }

  private deny(res: ServerResponse, status: number, code: string): void {
    res.writeHead(status, { 'content-type': 'application/xml' });
    res.end(`<?xml version="1.0"?><Error><Code>${code}</Code></Error>`);
  }

  /** Recomputes the SigV4 signature from the received request. */
  private verify(
    req: IncomingMessage,
    url: URL,
    amzDate: string,
    signedHeaderNames: string[],
    presented: string,
    query: Record<string, string>,
  ): boolean {
    const headers: Record<string, string> = {};
    for (const name of signedHeaderNames) {
      const value = name === 'host' ? req.headers.host : req.headers[name];
      if (typeof value !== 'string') return false;
      headers[name] = value;
    }
    const { canonicalRequest } = buildCanonicalRequest({
      method: req.method ?? 'GET',
      path: decodeURIComponent(url.pathname),
      query,
      headers,
      payloadHash:
        typeof req.headers['x-amz-content-sha256'] === 'string'
          ? req.headers['x-amz-content-sha256']
          : UNSIGNED_PAYLOAD,
    });
    const expected = computeSignature(
      { accessKeyId: ACCESS_KEY, secretAccessKey: SECRET_KEY, region: REGION },
      amzDate,
      canonicalRequest,
    );
    return expected === presented;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://fake.invalid');
    const [, bucket, ...keyParts] = url.pathname.split('/');
    const key = keyParts.join('/');
    if (!bucket || !this.buckets.has(bucket)) return this.deny(res, 404, 'NoSuchBucket');

    const signature = url.searchParams.get('X-Amz-Signature');
    const authorization = req.headers.authorization;
    if (signature) {
      // Presigned (query-string) auth, with expiry enforced.
      const amzDate = url.searchParams.get('X-Amz-Date') ?? '';
      const expires = Number(url.searchParams.get('X-Amz-Expires'));
      const mintedMs = Date.parse(
        amzDate.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, '$1-$2-$3T$4:$5:$6Z'),
      );
      if (!Number.isFinite(mintedMs) || Date.now() > mintedMs + expires * 1000) {
        return this.deny(res, 403, 'RequestExpired');
      }
      const query: Record<string, string> = {};
      for (const [name, value] of url.searchParams) {
        if (name !== 'X-Amz-Signature') query[name] = value;
      }
      const signedNames = (url.searchParams.get('X-Amz-SignedHeaders') ?? '').split(';');
      if (!this.verify(req, url, amzDate, signedNames, signature, query)) {
        return this.deny(res, 403, 'SignatureDoesNotMatch');
      }
    } else if (authorization) {
      const match =
        /^AWS4-HMAC-SHA256 Credential=[^,]+, SignedHeaders=([^,]+), Signature=([0-9a-f]+)$/.exec(
          authorization,
        );
      const amzDate = req.headers['x-amz-date'];
      if (!match || typeof amzDate !== 'string') return this.deny(res, 403, 'InvalidAccessKeyId');
      const [, signedHeaders, presented] = match as unknown as [string, string, string];
      const query: Record<string, string> = {};
      for (const [name, value] of url.searchParams) query[name] = value;
      if (!this.verify(req, url, amzDate, signedHeaders.split(';'), presented, query)) {
        return this.deny(res, 403, 'SignatureDoesNotMatch');
      }
    } else if (!(bucket === PUBLIC_BUCKET && req.method === 'GET')) {
      // Unsigned: only the public bucket's GETs are anonymous. This
      // is the bucket-policy shape the runbook prescribes.
      return this.deny(res, 403, 'AccessDenied');
    }

    const mapKey = `${bucket}/${key}`;
    if (req.method === 'PUT' && url.searchParams.has('tagging')) {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const stored = this.objects.get(mapKey);
      if (!stored) return this.deny(res, 404, 'NoSuchKey');
      const value = /<Value>([^<]+)<\/Value>/.exec(Buffer.concat(chunks).toString())?.[1];
      stored.tags = `etarkari-state=${value}`;
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === 'PUT') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      this.objects.set(mapKey, {
        bytes: Buffer.concat(chunks),
        contentType: req.headers['content-type'] ?? 'application/octet-stream',
        tags:
          typeof req.headers['x-amz-tagging'] === 'string' ? req.headers['x-amz-tagging'] : null,
      });
      res.writeHead(200, { etag: '"fake-etag"' });
      res.end();
      return;
    }
    const stored = this.objects.get(mapKey);
    if (req.method === 'DELETE') {
      this.objects.delete(mapKey);
      res.writeHead(204);
      res.end();
      return;
    }
    if (!stored) return this.deny(res, 404, 'NoSuchKey');
    if (req.method === 'HEAD') {
      res.writeHead(200, {
        'content-length': String(stored.bytes.length),
        'content-type': stored.contentType,
      });
      res.end();
      return;
    }
    if (req.method === 'GET') {
      const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
      if (range) {
        const slice = stored.bytes.subarray(Number(range[1]), Number(range[2]) + 1);
        res.writeHead(206, {
          'content-length': String(slice.length),
          'content-range': `bytes ${range[1]}-${Number(range[1]) + slice.length - 1}/${stored.bytes.length}`,
          'content-type': stored.contentType,
        });
        res.end(slice);
        return;
      }
      res.writeHead(200, {
        'content-length': String(stored.bytes.length),
        'content-type': stored.contentType,
      });
      res.end(stored.bytes);
      return;
    }
    return this.deny(res, 405, 'MethodNotAllowed');
  }
}

function fakeConfig(overrides: Record<string, unknown>): AppConfig {
  return {
    STORAGE_PROVIDER: 's3',
    S3_REGION: REGION,
    S3_BUCKET: PRIVATE_BUCKET,
    S3_PUBLIC_BUCKET: PUBLIC_BUCKET,
    S3_ACCESS_KEY_ID: ACCESS_KEY,
    S3_SECRET_ACCESS_KEY: SECRET_KEY,
    S3_FORCE_PATH_STYLE: true,
    S3_PUBLIC_BASE_URL: 'https://cdn.example.invalid',
    S3_SIGNED_DOWNLOAD_TTL_SECONDS: 300,
    ...overrides,
  } as unknown as AppConfig;
}

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(200, 7),
]);
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(300, 3)]);
const ACTOR = '11111111-1111-4111-8111-111111111111';

describe('S3StorageAdapter (fake S3)', () => {
  const fake = new FakeS3(new Set([PRIVATE_BUCKET, PUBLIC_BUCKET]));
  let adapter: S3StorageAdapter;

  beforeAll(async () => {
    await fake.start();
    adapter = new S3StorageAdapter(fakeConfig({ S3_ENDPOINT: fake.endpoint }));
  });

  afterAll(async () => {
    await fake.stop();
  });

  async function uploadViaGrant(
    purpose: 'product_image' | 'rider_document',
    contentType: 'image/png' | 'application/pdf',
    bytes: Buffer,
  ): Promise<string> {
    const key = generateStorageKey(purpose, contentType);
    const target = await adapter.createUploadTarget({
      uploadId: 'grant-id',
      storageKey: key,
      contentType,
      sizeBytes: bytes.length,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
    const put = await fetch(target.uploadUrl, {
      method: 'PUT',
      headers: target.headers,
      body: bytes,
    });
    expect(put.status).toBe(200);
    return key;
  }

  it('grant -> presigned PUT -> stat/prefix/stream for a public image in the public bucket', async () => {
    const key = await uploadViaGrant('product_image', 'image/png', PNG);
    expect(fake.objects.has(`${PUBLIC_BUCKET}/${key}`)).toBe(true);
    // Born lifecycle-expirable; confirm's retag exempts it.
    expect(fake.objects.get(`${PUBLIC_BUCKET}/${key}`)?.tags).toBe('etarkari-state=unconfirmed');
    await adapter.markObjectConfirmed(key);
    expect(fake.objects.get(`${PUBLIC_BUCKET}/${key}`)?.tags).toBe('etarkari-state=confirmed');
    expect(fake.objects.has(`${PRIVATE_BUCKET}/${key}`)).toBe(false);

    expect(await adapter.statObject(key)).toEqual({ sizeBytes: PNG.length });
    expect((await adapter.readPrefix(key, 16))?.equals(PNG.subarray(0, 16))).toBe(true);
    const opened = await adapter.openReadStream(key);
    expect(opened?.sizeBytes).toBe(PNG.length);
    const chunks: Buffer[] = [];
    for await (const chunk of opened?.stream ?? []) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(PNG)).toBe(true);

    // Public path: CDN URL minted, and the object itself is
    // anonymously readable from the public bucket.
    expect(adapter.publicUrl(key, 'product_image')).toBe(`https://cdn.example.invalid/${key}`);
    const anonymous = await fetch(`${fake.endpoint}/${PUBLIC_BUCKET}/${key}`);
    expect(anonymous.status).toBe(200);
    expect(Buffer.from(await anonymous.arrayBuffer()).equals(PNG)).toBe(true);
  });

  it('keeps private documents out of the public bucket and off anonymous reads', async () => {
    const key = await uploadViaGrant('rider_document', 'application/pdf', PDF);
    expect(fake.objects.has(`${PRIVATE_BUCKET}/${key}`)).toBe(true);
    expect(adapter.publicUrl(key, 'rider_document')).toBeNull();

    const anonymous = await fetch(`${fake.endpoint}/${PRIVATE_BUCKET}/${key}`);
    expect(anonymous.status).toBe(403);
    await anonymous.text();
  });

  it('mints a presigned GET that works, then expires (KYC acceptance)', async () => {
    const key = await uploadViaGrant('rider_document', 'application/pdf', PDF);
    const minted = await adapter.createSignedDownloadUrl({
      storageKey: key,
      purpose: 'rider_document',
      actorUserId: ACTOR,
      expiresAt: new Date(Date.now() + 1500),
    });
    const live = await fetch(minted.url);
    expect(live.status).toBe(200);
    expect(Buffer.from(await live.arrayBuffer()).equals(PDF)).toBe(true);

    // Tampered signature: 403, same as expired.
    const tampered = minted.url.replace(/X-Amz-Signature=[0-9a-f]/, (m) =>
      m.endsWith('0') ? `${m.slice(0, -1)}1` : `${m.slice(0, -1)}0`,
    );
    expect((await fetch(tampered)).status).toBe(403);

    await new Promise((resolve) => setTimeout(resolve, 1700));
    const expired = await fetch(minted.url);
    expect(expired.status).toBe(403);
    expect(await expired.text()).toContain('RequestExpired');
  });

  it('refuses over-long signed TTLs and signing public purposes', async () => {
    await expect(
      adapter.createSignedDownloadUrl({
        storageKey: generateStorageKey('rider_document', 'application/pdf'),
        purpose: 'rider_document',
        actorUserId: ACTOR,
        expiresAt: new Date(Date.now() + 6 * 60 * 1000),
      }),
    ).rejects.toMatchObject({ statusCode: 422 });
    await expect(
      adapter.createSignedDownloadUrl({
        storageKey: generateStorageKey('product_image', 'image/png'),
        purpose: 'product_image',
        actorUserId: ACTOR,
        expiresAt: new Date(Date.now() + 60 * 1000),
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('binds content-type and content-length into the presigned PUT', async () => {
    const key = generateStorageKey('product_image', 'image/png');
    const target = await adapter.createUploadTarget({
      uploadId: 'grant-id',
      storageKey: key,
      contentType: 'image/png',
      sizeBytes: PNG.length,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
    const wrongType = await fetch(target.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/jpeg' },
      body: PNG,
    });
    expect(wrongType.status).toBe(403);
    await wrongType.text();

    const wrongSize = await fetch(target.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: PNG.subarray(0, 50),
    });
    expect(wrongSize.status).toBe(403);
    await wrongSize.text();
    expect(await adapter.statObject(key)).toBeNull();
  });

  it('expires the presigned PUT with the grant', async () => {
    const key = generateStorageKey('return_photo', 'image/png');
    const target = await adapter.createUploadTarget({
      uploadId: 'grant-id',
      storageKey: key,
      contentType: 'image/png',
      sizeBytes: PNG.length,
      expiresAt: new Date(Date.now() + 1200),
    });
    await new Promise((resolve) => setTimeout(resolve, 1400));
    const put = await fetch(target.uploadUrl, {
      method: 'PUT',
      headers: target.headers,
      body: PNG,
    });
    expect(put.status).toBe(403);
    await put.text();
  });

  it('answers null for absent objects and deletes idempotently (cleanup shape)', async () => {
    const key = generateStorageKey('return_photo', 'image/png');
    expect(await adapter.statObject(key)).toBeNull();
    expect(await adapter.readPrefix(key, 16)).toBeNull();
    expect(await adapter.openReadStream(key)).toBeNull();
    await expect(adapter.deleteObject(key)).resolves.toBeUndefined();

    const uploaded = await uploadViaGrant('product_image', 'image/png', PNG);
    await adapter.deleteObject(uploaded);
    expect(await adapter.statObject(uploaded)).toBeNull();
    await expect(adapter.deleteObject(uploaded)).resolves.toBeUndefined();
  });

  it('maps provider errors loud, without key or secret in the message', async () => {
    // A 404 reads as absent (HEAD cannot distinguish a missing
    // bucket from a missing key — no body either way, on real S3
    // too). A 403 is an operator problem and must fail loud with
    // the provider code.
    const wrongBucket = new S3StorageAdapter(
      fakeConfig({ S3_ENDPOINT: fake.endpoint, S3_BUCKET: 'no-such-bucket' }),
    );
    const key = generateStorageKey('rider_document', 'application/pdf');
    expect(await wrongBucket.statObject(key)).toBeNull();
    const wrongSecret = new S3StorageAdapter(
      fakeConfig({ S3_ENDPOINT: fake.endpoint, S3_SECRET_ACCESS_KEY: 'wrong-secret' }),
    );
    try {
      await wrongSecret.readPrefix(key, 16);
      expect.unreachable();
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain('SignatureDoesNotMatch');
      expect(message).not.toContain(key);
      expect(message).not.toContain(SECRET_KEY);
      expect((error as { code: string }).code).toBe('INTERNAL_ERROR');
    }

    const dead = new S3StorageAdapter(fakeConfig({ S3_ENDPOINT: 'http://127.0.0.1:1' }));
    await expect(dead.statObject(key)).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
  });

  it('refuses hostile keys as 404 and the API content route as direct-to-storage', async () => {
    await expect(adapter.statObject('../secret')).rejects.toMatchObject({ statusCode: 404 });
    await expect(adapter.deleteObject('/etc/passwd')).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      adapter.receiveUpload({
        storageKey: generateStorageKey('product_image', 'image/png'),
        body: (async function* () {})() as never,
        maxBytes: 1,
      }),
    ).rejects.toMatchObject({ statusCode: 422 });
    await expect(
      adapter.verifySignedDownload({
        storageKey: generateStorageKey('rider_document', 'application/pdf'),
        actorUserId: ACTOR,
        expiresAt: 0,
        signature: 'x',
      }),
    ).resolves.toBe(false);
  });

  it('single-bucket layout puts public purposes in S3_BUCKET', async () => {
    const single = new S3StorageAdapter(
      fakeConfig({ S3_ENDPOINT: fake.endpoint, S3_PUBLIC_BUCKET: undefined }),
    );
    const key = generateStorageKey('banner_image', 'image/png');
    const target = await single.createUploadTarget({
      uploadId: 'grant-id',
      storageKey: key,
      contentType: 'image/png',
      sizeBytes: PNG.length,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
    const put = await fetch(target.uploadUrl, {
      method: 'PUT',
      headers: target.headers,
      body: PNG,
    });
    expect(put.status).toBe(200);
    expect(fake.objects.has(`${PRIVATE_BUCKET}/${key}`)).toBe(true);
    expect(single.describe()).toContain('single-bucket');
  });

  it('virtual-host style puts the bucket in the hostname', async () => {
    const virtual = new S3StorageAdapter(
      fakeConfig({
        S3_ENDPOINT: 'https://s3.example.invalid',
        S3_FORCE_PATH_STYLE: false,
      }),
    );
    const target = await virtual.createUploadTarget({
      uploadId: 'grant-id',
      storageKey: generateStorageKey('product_image', 'image/png'),
      contentType: 'image/png',
      sizeBytes: 10,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
    expect(new URL(target.uploadUrl).host).toBe(`${PUBLIC_BUCKET}.s3.example.invalid`);
    const signed = await virtual.createSignedDownloadUrl({
      storageKey: generateStorageKey('rider_document', 'application/pdf'),
      purpose: 'rider_document',
      actorUserId: ACTOR,
      expiresAt: new Date(Date.now() + 60 * 1000),
    });
    expect(new URL(signed.url).host).toBe(`${PRIVATE_BUCKET}.s3.example.invalid`);
    // No public base configured: no invented URL.
    const noBase = new S3StorageAdapter(
      fakeConfig({ S3_ENDPOINT: fake.endpoint, S3_PUBLIC_BASE_URL: undefined }),
    );
    const key = generateStorageKey('banner_image', 'image/png');
    expect(noBase.publicUrl(key, 'banner_image')).toBeNull();
  });
});
