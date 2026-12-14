/**
 * Minimal QR encoder for TOTP enrollment (T9.01).
 *
 * No new dependencies is a project rule and no QR library exists in the
 * workspace, so the enrollment screen renders its `otpauth://` URI with
 * this encoder: byte mode, error-correction level M, versions 1–10
 * (byte capacity 213 — an otpauth URI with a 32-char secret, issuer and
 * an email label is ~120 bytes, so version 10 is generous headroom; a
 * longer input returns null and the screen falls back to the manual
 * secret, which is always shown beside the code anyway).
 *
 * The construction is the standard one (ISO/IEC 18004): data codewords
 * with mode/count/pad, Reed–Solomon over GF(256) with primitive 0x11D,
 * block interleaving, function patterns, all eight masks scored by the
 * four penalty rules, format/version BCH information. It is pure and
 * deterministic; `qr.test.ts` pins structure (finder/timing/format
 * placement, capacity boundaries) and known-answer matrices.
 */

const MIN_VERSION = 1;
const MAX_VERSION = 10;

/** EC codewords per block, level M, indexed by version (1-based). */
const ECC_PER_BLOCK_M = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
/** Number of EC blocks, level M, indexed by version (1-based). */
const NUM_BLOCKS_M = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
/** Alignment pattern centre coordinates per version (1-based). */
const ALIGNMENT_CENTRES: readonly (readonly number[])[] = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

export interface QrMatrix {
  version: number;
  /** Module count per side (without quiet zone). */
  size: number;
  /** Row-major modules; true = dark. */
  modules: boolean[][];
}

function numRawDataModules(version: number): number {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const numAlign = Math.floor(version / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}

function numDataCodewords(version: number): number {
  return (
    Math.floor(numRawDataModules(version) / 8) -
    (ECC_PER_BLOCK_M[version] as number) * (NUM_BLOCKS_M[version] as number)
  );
}

/** Byte-mode capacity at level M for a version (count field widens at v10). */
export function qrByteCapacity(version: number): number {
  const countBits = version <= 9 ? 8 : 16;
  return Math.floor((numDataCodewords(version) * 8 - 4 - countBits) / 8);
}

class BitBuffer {
  bits: number[] = [];
  append(value: number, length: number): void {
    for (let i = length - 1; i >= 0; i--) this.bits.push((value >>> i) & 1);
  }
  get length(): number {
    return this.bits.length;
  }
}

function dataCodewords(bytes: Uint8Array, version: number): number[] {
  const capacityBits = numDataCodewords(version) * 8;
  const buffer = new BitBuffer();
  buffer.append(0x4, 4); // byte mode
  buffer.append(bytes.length, version <= 9 ? 8 : 16);
  for (const byte of bytes) buffer.append(byte, 8);
  // Terminator + byte alignment + pad bytes 0xEC 0x11.
  buffer.append(0, Math.min(4, capacityBits - buffer.length));
  buffer.append(0, (8 - (buffer.length % 8)) % 8);
  for (let pad = 0xec; buffer.length < capacityBits; pad ^= 0xec ^ 0x11) {
    buffer.append(pad, 8);
  }
  const codewords: number[] = [];
  for (let i = 0; i < buffer.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | (buffer.bits[i + j] as number);
    codewords.push(byte);
  }
  return codewords;
}

// --- Reed–Solomon over GF(256), primitive polynomial x^8+x^4+x^3+x^2+1 ---

function gfMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    if (((y >>> i) & 1) !== 0) z ^= x;
  }
  return z & 0xff;
}

function reedSolomonDivisor(degree: number): number[] {
  const result = new Array<number>(degree - 1).fill(0);
  result.push(1);
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMultiply(result[j] as number, root);
      if (j + 1 < result.length) result[j] = (result[j] as number) ^ (result[j + 1] as number);
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

function reedSolomonRemainder(data: number[], divisor: number[]): number[] {
  const result = new Array<number>(divisor.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ (result.shift() as number);
    result.push(0);
    divisor.forEach((coefficient, i) => {
      result[i] = (result[i] as number) ^ gfMultiply(coefficient, factor);
    });
  }
  return result;
}

/** Data + EC codewords, block-interleaved, ready to place. */
function interleavedCodewords(data: number[], version: number): number[] {
  const numBlocks = NUM_BLOCKS_M[version] as number;
  const eccPerBlock = ECC_PER_BLOCK_M[version] as number;
  const rawCodewords = Math.floor(numRawDataModules(version) / 8);
  const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
  const shortBlockLen = Math.floor(rawCodewords / numBlocks);
  const divisor = reedSolomonDivisor(eccPerBlock);

  const blocks: number[][] = [];
  let offset = 0;
  for (let i = 0; i < numBlocks; i++) {
    const dataLen = shortBlockLen - eccPerBlock + (i < numShortBlocks ? 0 : 1);
    const block = data.slice(offset, offset + dataLen);
    offset += dataLen;
    // Short blocks carry a dummy pad byte between data and EC so every
    // block has the same length; the interleave below skips that slot.
    const pad = i < numShortBlocks ? [0] : [];
    blocks.push([...block, ...pad, ...reedSolomonRemainder(block, divisor)]);
  }
  const result: number[] = [];
  const maxLen = Math.max(...blocks.map((block) => block.length));
  for (let i = 0; i < maxLen; i++) {
    blocks.forEach((block, j) => {
      // Skip the pad position in short blocks (the EC starts one earlier).
      if (i !== shortBlockLen - eccPerBlock || j >= numShortBlocks) {
        const value = block[i];
        if (value !== undefined) result.push(value);
      }
    });
  }
  return result;
}

// --- Matrix construction ---

type Grid = (boolean | null)[][];

function drawFunctionPatterns(version: number): Grid {
  const size = version * 4 + 17;
  const grid: Grid = Array.from({ length: size }, () => new Array<boolean | null>(size).fill(null));
  const set = (x: number, y: number, dark: boolean) => {
    if (x >= 0 && x < size && y >= 0 && y < size) (grid[y] as (boolean | null)[])[x] = dark;
  };

  // Timing patterns.
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  // Finder patterns with separators.
  const finder = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    }
  };
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);
  // Alignment patterns (skipping the three finder corners).
  const centres = ALIGNMENT_CENTRES[version] as readonly number[];
  for (const cy of centres) {
    for (const cx of centres) {
      const corner =
        (cx === centres[0] && cy === centres[0]) ||
        (cx === centres[0] && cy === centres[centres.length - 1]) ||
        (cx === centres[centres.length - 1] && cy === centres[0]);
      if (corner) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }
  // Reserve format information (drawn for real once the mask is chosen)
  // and draw version information for v >= 7.
  drawFormatBits(grid, 0);
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) !== 0;
      set(size - 11 + (i % 3), Math.floor(i / 3), dark);
      set(Math.floor(i / 3), size - 11 + (i % 3), dark);
    }
  }
  return grid;
}

function drawFormatBits(grid: Grid, mask: number): void {
  const size = grid.length;
  const set = (x: number, y: number, dark: boolean) => {
    (grid[y] as (boolean | null)[])[x] = dark;
  };
  // Level M format indicator is 0b00; data = indicator << 3 | mask.
  const data = mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = ((data << 10) | rem) ^ 0x5412;
  const bit = (i: number) => ((bits >>> i) & 1) !== 0;
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true); // dark module
}

function placeData(grid: Grid, codewords: number[]): void {
  const size = grid.length;
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  // Zigzag upward from the bottom-right in two-column strips, skipping
  // the vertical timing column (x = 6).
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vertical = 0; vertical < size; vertical++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vertical : vertical;
        if ((grid[y] as (boolean | null)[])[x] === null) {
          let dark = false;
          if (bitIndex < totalBits) {
            dark = (((codewords[bitIndex >>> 3] as number) >>> (7 - (bitIndex & 7))) & 1) !== 0;
            bitIndex++;
          }
          (grid[y] as (boolean | null)[])[x] = dark;
        }
      }
    }
  }
}

function applyMask(grid: Grid, mask: number, functionModules: boolean[][]): void {
  const size = grid.length;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if ((functionModules[y] as boolean[])[x]) continue;
      let invert: boolean;
      switch (mask) {
        case 0:
          invert = (x + y) % 2 === 0;
          break;
        case 1:
          invert = y % 2 === 0;
          break;
        case 2:
          invert = x % 3 === 0;
          break;
        case 3:
          invert = (x + y) % 3 === 0;
          break;
        case 4:
          invert = (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
          break;
        case 5:
          invert = ((x * y) % 2) + ((x * y) % 3) === 0;
          break;
        case 6:
          invert = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
          break;
        default:
          invert = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
          break;
      }
      if (invert) {
        const row = grid[y] as (boolean | null)[];
        row[x] = !(row[x] as boolean);
      }
    }
  }
}

function penaltyScore(modules: boolean[][]): number {
  const size = modules.length;
  let score = 0;
  const at = (x: number, y: number) => (modules[y] as boolean[])[x] as boolean;

  // Rule 1: runs of >= 5 same-colour modules in a row/column.
  for (let y = 0; y < size; y++) {
    for (const horizontal of [true, false]) {
      let runColour = horizontal ? at(0, y) : at(y, 0);
      let runLength = 1;
      for (let i = 1; i < size; i++) {
        const colour = horizontal ? at(i, y) : at(y, i);
        if (colour === runColour) {
          runLength++;
        } else {
          if (runLength >= 5) score += 3 + (runLength - 5);
          runColour = colour;
          runLength = 1;
        }
      }
      if (runLength >= 5) score += 3 + (runLength - 5);
    }
  }
  // Rule 2: 2x2 blocks of one colour.
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const colour = at(x, y);
      if (colour === at(x + 1, y) && colour === at(x, y + 1) && colour === at(x + 1, y + 1)) {
        score += 3;
      }
    }
  }
  // Rule 3: finder-like patterns with a four-module light run either side.
  const pattern = [true, false, true, true, true, false, true];
  const matchesAt = (get: (i: number) => boolean, start: number) =>
    pattern.every((expected, i) => get(start + i) === expected);
  const lightRun = (get: (i: number) => boolean, start: number, step: number) => {
    for (let i = 0; i < 4; i++) {
      const index = start + step * i;
      if (index < 0 || index >= size) return true; // edge counts as quiet zone
      if (get(index)) return false;
    }
    return true;
  };
  for (let y = 0; y < size; y++) {
    for (const horizontal of [true, false]) {
      const get = (i: number) => (horizontal ? at(i, y) : at(y, i));
      for (let i = 0; i + 7 <= size; i++) {
        if (matchesAt(get, i) && (lightRun(get, i - 1, -1) || lightRun(get, i + 7, 1))) {
          score += 40;
        }
      }
    }
  }
  // Rule 4: deviation of the dark-module ratio from 50%.
  let dark = 0;
  for (const row of modules) for (const cell of row) if (cell) dark++;
  const total = size * size;
  const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
  score += Math.max(0, k) * 10;
  return score;
}

/**
 * Encodes text as a QR matrix, or null when it exceeds version-10
 * byte capacity at level M. UTF-8 bytes; otpauth URIs are ASCII.
 */
export function encodeQr(text: string): QrMatrix | null {
  const bytes = new TextEncoder().encode(text);
  let version = MIN_VERSION;
  while (version <= MAX_VERSION && bytes.length > qrByteCapacity(version)) version++;
  if (version > MAX_VERSION) return null;

  const codewords = interleavedCodewords(dataCodewords(bytes, version), version);
  const base = drawFunctionPatterns(version);
  const functionModules = base.map((row) => row.map((cell) => cell !== null));
  placeData(base, codewords);

  let best: boolean[][] | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = base.map((row) => row.map((cell) => cell === true));
    const grid: Grid = candidate.map((row) => [...row]);
    applyMask(grid, mask, functionModules);
    drawFormatBits(grid, mask);
    const modules = grid.map((row) => row.map((cell) => cell === true));
    const score = penaltyScore(modules);
    if (score < bestScore) {
      bestScore = score;
      best = modules;
    }
  }
  return { version, size: version * 4 + 17, modules: best as boolean[][] };
}
