import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppConfig } from '../config/config.module.js';
import { LocalStorageAdapter } from './local-storage.adapter.js';
import { S3StorageAdapter, S3_REQUIREMENTS } from './s3-storage.adapter.js';
import { generateStorageKey } from './upload-policy.js';

/**
 * The two storage adapters (T3.02): local disk behaviour against a
 * real temp directory (path safety, streaming cap, atomic landing),
 * and the S3 stub failing loudly with its requirements list.
 */

function fakeConfig(overrides: Record<string, unknown>): AppConfig {
  return overrides as unknown as AppConfig;
}

describe('LocalStorageAdapter', () => {
  let root: string;
  let adapter: LocalStorageAdapter;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'etarkari-storage-'));
    adapter = new LocalStorageAdapter(fakeConfig({ STORAGE_LOCAL_DIR: root }));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('mints an API-relative PUT target naming the upload id', async () => {
    const target = await adapter.createUploadTarget({
      uploadId: '0f8fad5b-d9cb-469f-a165-70867728950e',
      storageKey: generateStorageKey('product_image', 'image/jpeg'),
      contentType: 'image/jpeg',
      sizeBytes: 10,
      expiresAt: new Date(),
    });
    expect(target).toEqual({
      uploadUrl: '/api/v1/me/uploads/0f8fad5b-d9cb-469f-a165-70867728950e/content',
      method: 'PUT',
      headers: { 'Content-Type': 'image/jpeg' },
    });
  });

  it('streams bytes to disk and reads them back (stat, prefix, stream, delete)', async () => {
    const key = generateStorageKey('return_photo', 'image/png');
    const bytes = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(100, 7),
    ]);
    const received = await adapter.receiveUpload({
      storageKey: key,
      body: Readable.from([bytes.subarray(0, 10), bytes.subarray(10)]),
      maxBytes: bytes.length,
    });
    expect(received.sizeBytes).toBe(bytes.length);
    expect(await adapter.statObject(key)).toEqual({ sizeBytes: bytes.length });
    expect((await adapter.readPrefix(key, 8))?.equals(bytes.subarray(0, 8))).toBe(true);

    const opened = await adapter.openReadStream(key);
    expect(opened?.sizeBytes).toBe(bytes.length);
    const chunks: Buffer[] = [];
    for await (const chunk of opened?.stream ?? []) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(bytes)).toBe(true);

    await adapter.deleteObject(key);
    expect(await adapter.statObject(key)).toBeNull();
    // Idempotent: deleting again is success, not an error.
    await expect(adapter.deleteObject(key)).resolves.toBeUndefined();
    expect(await adapter.readPrefix(key, 8)).toBeNull();
    expect(await adapter.openReadStream(key)).toBeNull();
  });

  it('refuses bytes past the cap and leaves no object or temp file behind', async () => {
    const key = generateStorageKey('product_image', 'image/jpeg');
    await expect(
      adapter.receiveUpload({
        storageKey: key,
        body: Readable.from([Buffer.alloc(50), Buffer.alloc(50)]),
        maxBytes: 60,
      }),
    ).rejects.toMatchObject({ statusCode: 422 });
    expect(await adapter.statObject(key)).toBeNull();
    const purposeDir = path.join(root, 'product_image');
    expect(await readdir(purposeDir)).toEqual([]);
  });

  it('refuses hostile keys as 404 before touching the filesystem', async () => {
    for (const hostile of ['../secret', 'product_image/../../secret', '/etc/passwd']) {
      await expect(adapter.statObject(hostile)).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        adapter.receiveUpload({ storageKey: hostile, body: Readable.from([]), maxBytes: 1 }),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(adapter.deleteObject(hostile)).rejects.toMatchObject({ statusCode: 404 });
    }
  });

  it('mints public URLs only for public purposes', () => {
    const publicKey = generateStorageKey('product_image', 'image/webp');
    expect(adapter.publicUrl(publicKey, 'product_image')).toBe(`/api/v1/uploads/${publicKey}`);
    const privateKey = generateStorageKey('rider_document', 'application/pdf');
    expect(adapter.publicUrl(privateKey, 'rider_document')).toBeNull();
    expect(adapter.publicUrl('../etc/passwd', 'product_image')).toBeNull();
  });
});

describe('S3StorageAdapter (stub)', () => {
  const adapter = new S3StorageAdapter(fakeConfig({}));

  it('fails loudly with the requirements list on every bucket operation', async () => {
    const attempts = [
      () =>
        adapter.createUploadTarget({
          uploadId: 'x',
          storageKey: 'product_image/x.jpg',
          contentType: 'image/jpeg',
          sizeBytes: 1,
          expiresAt: new Date(),
        }),
      () => adapter.statObject('product_image/x.jpg'),
      () => adapter.readPrefix('product_image/x.jpg', 8),
      () => adapter.openReadStream('product_image/x.jpg'),
      () => adapter.deleteObject('product_image/x.jpg'),
    ];
    for (const attempt of attempts) {
      await expect(attempt()).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED' });
    }
    try {
      await adapter.statObject('product_image/x.jpg');
      expect.unreachable();
    } catch (error) {
      const message = (error as Error).message;
      for (const requirement of S3_REQUIREMENTS) expect(message).toContain(requirement);
      expect(message).toContain('T11.04');
    }
  });

  it('joins a configured public base URL for public purposes only', () => {
    const withBase = new S3StorageAdapter(
      fakeConfig({ S3_PUBLIC_BASE_URL: 'https://cdn.example.invalid/files/' }),
    );
    const key = generateStorageKey('banner_image', 'image/png');
    expect(withBase.publicUrl(key, 'banner_image')).toBe(
      `https://cdn.example.invalid/files/${key}`,
    );
    const privateKey = generateStorageKey('return_photo', 'image/png');
    expect(withBase.publicUrl(privateKey, 'return_photo')).toBeNull();
    // No base configured: no invented URL.
    expect(adapter.publicUrl(key, 'banner_image')).toBeNull();
  });
});
