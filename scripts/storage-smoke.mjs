#!/usr/bin/env node
/**
 * Object-storage smoke (T11.04): proves the real S3 adapter
 * (`apps/api/dist`) against a real S3-compatible endpoint — MinIO
 * locally, the provider bucket in staging. This is the acceptance
 * check from the roadmap, runnable by the owner after filling the
 * S3_* variables (docs/runbooks/storage.md §7):
 *
 *   1. presigned PUT grant -> upload a product image -> confirm
 *      stat/prefix -> anonymous GET via the public path;
 *   2. presigned PUT a rider document -> anonymous GET refused ->
 *      presigned GET works -> the same URL 403s after expiry;
 *   3. wrong content-type PUT refused by the signature binding;
 *   4. delete both objects (cleanup shape), stat answers absent.
 *
 * Usage (buckets must already exist; see the runbook):
 *   S3_ENDPOINT=… S3_REGION=… S3_BUCKET=… [S3_PUBLIC_BUCKET=…] \
 *   S3_ACCESS_KEY_ID=… S3_SECRET_ACCESS_KEY=… \
 *   [S3_FORCE_PATH_STYLE=true] [S3_PUBLIC_BASE_URL=…] \
 *   pnpm smoke:storage
 *
 * Without S3_PUBLIC_BASE_URL the public-path check fetches the
 * object unsigned from the endpoint (path style) or bucket host
 * (virtual-host style), which is what a CDN origin would serve.
 * Objects are deleted at the end even on failure. Credentials and
 * signed URLs are never printed.
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const adapterEntry = path.join(root, 'apps/api/dist/storage/s3-storage.adapter.js');
if (!existsSync(adapterEntry)) {
  console.error('FAIL  apps/api/dist missing — run `pnpm --filter @etarkari/api build` first');
  process.exit(1);
}
for (const name of [
  'S3_ENDPOINT',
  'S3_REGION',
  'S3_BUCKET',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
]) {
  if (!process.env[name]) {
    console.error(`FAIL  ${name} is required (see header)`);
    process.exit(1);
  }
}

const { S3StorageAdapter } = await import(adapterEntry);

const config = {
  STORAGE_PROVIDER: 's3',
  S3_ENDPOINT: process.env.S3_ENDPOINT,
  S3_REGION: process.env.S3_REGION,
  S3_BUCKET: process.env.S3_BUCKET,
  S3_PUBLIC_BUCKET: process.env.S3_PUBLIC_BUCKET || undefined,
  S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
  S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
  S3_FORCE_PATH_STYLE: process.env.S3_FORCE_PATH_STYLE === 'true',
  S3_PUBLIC_BASE_URL: process.env.S3_PUBLIC_BASE_URL || undefined,
  S3_SIGNED_DOWNLOAD_TTL_SECONDS: 300,
};
const storage = new S3StorageAdapter(config);
console.log(`storage: ${storage.describe()}`);

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(512, 7),
]);
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(512, 3)]);

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`PASS  ${name}`);
  } else {
    failed += 1;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const imageKey = `product_image/${randomUUID()}.png`;
const documentKey = `rider_document/${randomUUID()}.pdf`;

async function putViaGrant(key, contentType, bytes) {
  const target = await storage.createUploadTarget({
    uploadId: randomUUID(),
    storageKey: key,
    contentType,
    sizeBytes: bytes.length,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  return fetch(target.uploadUrl, { method: 'PUT', headers: target.headers, body: bytes });
}

try {
  // 1. Public image: grant -> PUT -> confirm reads -> public path.
  const imagePut = await putViaGrant(imageKey, 'image/png', PNG);
  check('presigned PUT product image', imagePut.status === 200, `status ${imagePut.status}`);
  await imagePut.text();

  const stat = await storage.statObject(imageKey);
  check('confirm stat (size)', stat?.sizeBytes === PNG.length, JSON.stringify(stat));
  const prefix = await storage.readPrefix(imageKey, 16);
  check('confirm prefix (magic bytes)', prefix?.equals(PNG.subarray(0, 16)) === true);
  await storage.markObjectConfirmed(imageKey);
  check('confirm retag (lifecycle exemption)', true);

  const publicUrl = storage.publicUrl(imageKey, 'product_image');
  let publicFetchUrl = publicUrl;
  if (!publicFetchUrl) {
    // No CDN base: fetch unsigned from where the object lives.
    const endpoint = new URL(config.S3_ENDPOINT);
    const bucket = config.S3_PUBLIC_BUCKET ?? config.S3_BUCKET;
    publicFetchUrl = config.S3_FORCE_PATH_STYLE
      ? `${endpoint.origin}/${bucket}/${imageKey}`
      : `${endpoint.protocol}//${bucket}.${endpoint.host}/${imageKey}`;
  }
  const publicGet = await fetch(publicFetchUrl);
  const publicBytes = Buffer.from(await publicGet.arrayBuffer());
  check(
    `product image loads via public path${publicUrl ? ' (S3_PUBLIC_BASE_URL)' : ''}`,
    publicGet.status === 200 && publicBytes.equals(PNG),
    `status ${publicGet.status}`,
  );

  // 2. Private document: PUT -> anonymous refused -> signed GET -> expiry.
  const documentPut = await putViaGrant(documentKey, 'application/pdf', PDF);
  check('presigned PUT rider document', documentPut.status === 200, `status ${documentPut.status}`);
  await documentPut.text();
  check(
    'no public URL for private purpose',
    storage.publicUrl(documentKey, 'rider_document') === null,
  );
  await storage.markObjectConfirmed(documentKey);

  const endpoint = new URL(config.S3_ENDPOINT);
  const anonymousUrl = config.S3_FORCE_PATH_STYLE
    ? `${endpoint.origin}/${config.S3_BUCKET}/${documentKey}`
    : `${endpoint.protocol}//${config.S3_BUCKET}.${endpoint.host}/${documentKey}`;
  const anonymous = await fetch(anonymousUrl);
  check(
    'anonymous GET of KYC document refused',
    anonymous.status === 403,
    `status ${anonymous.status}`,
  );
  await anonymous.text();

  const minted = await storage.createSignedDownloadUrl({
    storageKey: documentKey,
    purpose: 'rider_document',
    actorUserId: randomUUID(),
    expiresAt: new Date(Date.now() + 2000),
  });
  const signedGet = await fetch(minted.url);
  const signedBytes = Buffer.from(await signedGet.arrayBuffer());
  check(
    'presigned GET KYC document',
    signedGet.status === 200 && signedBytes.equals(PDF),
    `status ${signedGet.status}`,
  );

  await new Promise((resolve) => setTimeout(resolve, 2600));
  const expiredGet = await fetch(minted.url);
  check(
    'KYC document URL expires (403 after TTL)',
    expiredGet.status === 403,
    `status ${expiredGet.status}`,
  );
  await expiredGet.text();

  // 3. Signature binding: a grant for image/png cannot PUT image/jpeg.
  const boundKey = `product_image/${randomUUID()}.png`;
  const boundTarget = await storage.createUploadTarget({
    uploadId: randomUUID(),
    storageKey: boundKey,
    contentType: 'image/png',
    sizeBytes: PNG.length,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  const wrongType = await fetch(boundTarget.uploadUrl, {
    method: 'PUT',
    headers: { ...boundTarget.headers, 'Content-Type': 'image/jpeg' },
    body: PNG,
  });
  check('wrong content-type PUT refused', wrongType.status === 403, `status ${wrongType.status}`);
  await wrongType.text();
  check('refused PUT left no object', (await storage.statObject(boundKey)) === null);
} finally {
  // 4. Cleanup shape: delete is idempotent, stat answers absent.
  for (const key of [imageKey, documentKey]) {
    await storage.deleteObject(key).catch(() => undefined);
  }
  check('delete + stat absent (cleanup)', (await storage.statObject(imageKey)) === null);
  check('private object deleted', (await storage.statObject(documentKey)) === null);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
