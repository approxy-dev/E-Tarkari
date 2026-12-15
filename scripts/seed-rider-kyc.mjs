#!/usr/bin/env node
/**
 * Encrypts the demo riders' KYC identity numbers for the seed
 * (overnight fix 2). The seed SQL used to carry dummy bytes
 * (`\x1101`), so `GET /me/rider` for a seeded approved rider 500'd
 * on decrypt. This emits UPDATE statements with real AES-256-GCM
 * ciphertext in the API's format (`apps/api/src/crypto/aes-gcm.ts`:
 * [version][12-byte nonce][16-byte tag][ciphertext], purpose as
 * AAD) plus the HMAC duplicate-detection hashes, using
 * ENCRYPTION_KEY / ENCRYPTION_KEY_VERSION / HMAC_KEY from the
 * environment, falling back to the published dev values in
 * `apps/api/.env.example`. `pnpm db:seed` applies the output;
 * run it standalone to re-encrypt after rotating dev keys:
 *
 *   node scripts/seed-rider-kyc.mjs | psql ...
 *
 * Demo numbers only — never put a real identity number here.
 */
import { createCipheriv, createHmac, randomBytes } from 'node:crypto';

const DEV_ENCRYPTION_KEY = 'ZGV2X29ubHlfZXRhcmthcmlfZW5jcnlwdGlvbl9rZXk=';
const DEV_HMAC_KEY = 'etarkari-dev-only-hmac-key-not-a-real-secret';

const key = Buffer.from(process.env.ENCRYPTION_KEY ?? DEV_ENCRYPTION_KEY, 'base64');
if (key.length !== 32) {
  console.error(`ENCRYPTION_KEY must decode to 32 bytes, got ${key.length}`);
  process.exit(1);
}
const version = Number(process.env.ENCRYPTION_KEY_VERSION ?? 1);
const hmacKey = process.env.HMAC_KEY ?? DEV_HMAC_KEY;

function encrypt(purpose, plaintext) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(purpose, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from([version]), nonce, cipher.getAuthTag(), ciphertext]);
}

function identityHash(domain, canonical) {
  return createHmac('sha256', hmacKey).update(`${domain}|${canonical}`).digest();
}

/** Seeded riders (db/seeds/0100_seed_demo.sql) and their demo numbers. */
const RIDERS = [
  { id: '00000000-0000-4000-8000-000000000121', citizenship: '27017201111', license: '0101231111' },
  { id: '00000000-0000-4000-8000-000000000122', citizenship: '27017202222', license: '0101232222' },
  { id: '00000000-0000-4000-8000-000000000123', citizenship: '27017203333', license: '0101233333' },
];

const hex = (buf) => `'\\x${buf.toString('hex')}'`;
for (const rider of RIDERS) {
  console.log(
    `UPDATE riders SET citizenship_no_enc = ${hex(encrypt('riders.citizenship_no_enc', rider.citizenship))}, ` +
      `citizenship_no_hash = ${hex(identityHash('rider-citizenship', rider.citizenship))}, ` +
      `license_no_enc = ${hex(encrypt('riders.license_no_enc', rider.license))}, ` +
      `license_no_hash = ${hex(identityHash('rider-license', rider.license))} ` +
      `WHERE id = '${rider.id}';`,
  );
}
