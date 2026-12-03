import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

export const sha256Bytes = (b: Uint8Array): string => bytesToHex(sha256(b));
export const text = (s: string): Uint8Array => strToU8(s);
export const fromText = (b: Uint8Array): string => strFromU8(b);

/** Feste Zeitstempel → gleicher Inhalt ergibt gleiche ZIP-Bytes. */
const FIXED_MTIME = new Date('2000-01-01T00:00:00Z');

export function zip(files: Record<string, Uint8Array>): Uint8Array {
  const z: Zippable = {};
  for (const [path, data] of Object.entries(files)) z[path] = [data, { level: 6, mtime: FIXED_MTIME }];
  return zipSync(z);
}

export function unzip(bytes: Uint8Array, maxTotal: number): Record<string, Uint8Array> {
  let total = 0;
  return unzipSync(bytes, {
    filter: (f) => {
      total += f.originalSize;
      if (total > maxTotal) throw new Error('Backup entpackt zu groß');
      return true;
    },
  });
}
