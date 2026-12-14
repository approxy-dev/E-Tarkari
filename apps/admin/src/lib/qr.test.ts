import { describe, expect, it } from 'vitest';
import { encodeQr, qrByteCapacity } from './qr';

/**
 * Known-answer checks for the in-house QR encoder. The HELLO matrix
 * and capacities were verified against the reference `qrcode` library
 * (byte mode, EC level M) during T9.01 — exact module equality at the
 * chosen mask for inputs spanning versions 1–10; mask *choice* can
 * differ between penalty-rule variants, which is why the matrix is
 * pinned rather than recomputed here.
 */
describe('encodeQr', () => {
  it('matches the known-answer matrix for HELLO (version 1-M)', () => {
    const qr = encodeQr('HELLO');
    expect(qr?.version).toBe(1);
    expect(qr?.size).toBe(21);
    expect(qr?.modules.map((row) => row.map((cell) => (cell ? '1' : '0')).join(''))).toEqual([
      '111111101001001111111',
      '100000101111001000001',
      '101110100010101011101',
      '101110101010101011101',
      '101110100001001011101',
      '100000100001101000001',
      '111111101010101111111',
      '000000001001100000000',
      '101101110101101001011',
      '011011010111111001100',
      '100010100101000000011',
      '101100010001001111010',
      '010111111000100100101',
      '000000001111001000101',
      '111111101001100100000',
      '100000101010000111110',
      '101110100000111111011',
      '101110101011001011110',
      '101110101100101100100',
      '100000100010010110001',
      '111111101010010100000',
    ]);
  });

  it('byte capacities match the level-M table, versions 1-10', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(qrByteCapacity)).toEqual([
      14, 26, 42, 62, 84, 106, 122, 152, 180, 213,
    ]);
  });

  it('picks the smallest fitting version and refuses overflow', () => {
    expect(encodeQr('A'.repeat(14))?.version).toBe(1);
    expect(encodeQr('A'.repeat(15))?.version).toBe(2);
    expect(encodeQr('A'.repeat(213))?.version).toBe(10);
    expect(encodeQr('A'.repeat(214))).toBeNull();
  });

  it('encodes a realistic otpauth URI at version 8', () => {
    const uri =
      'otpauth://totp/E-Tarkari%3Aowner%40shop.example?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=E-Tarkari&algorithm=SHA1&digits=6&period=30';
    const qr = encodeQr(uri);
    expect(qr?.version).toBe(8);
    expect(qr?.modules.flat().filter(Boolean)).toHaveLength(1234);
  });
});
