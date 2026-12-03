/**
 * Kanonisches JSON (docs/architecture/04-app-definitionsschema.md §4): Objektschlüssel sortiert (UTF-16-Codeeinheiten),
 * keine Leerzeichen, Array-Reihenfolge bleibt (sie ist Bedeutung). Undefinierte Werte in Objekten entfallen.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

export function canonicalJson(value: unknown): string {
  return write(value, '$');
}

function write(v: unknown, path: string): string {
  if (v === null) return 'null';
  switch (typeof v) {
    case 'string':
      return JSON.stringify(v.normalize('NFC'));
    case 'boolean':
      return v ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(v)) throw new TypeError(`Nicht endliche Zahl bei ${path}`);
      return Object.is(v, -0) ? '0' : JSON.stringify(v);
    case 'bigint':
      throw new TypeError(`BigInt bei ${path} – vorher in eine kanonische Darstellung umwandeln`);
    case 'object': {
      if (Array.isArray(v)) return `[${v.map((x, i) => (x === undefined ? 'null' : write(x, `${path}[${i}]`))).join(',')}]`;
      const keys = Object.keys(v as object)
        .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
        .sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${write((v as Record<string, unknown>)[k], `${path}.${k}`)}`).join(',')}}`;
    }
    default:
      throw new TypeError(`Nicht serialisierbarer Wert (${typeof v}) bei ${path}`);
  }
}

export function sha256Hex(text: string): string {
  return bytesToHex(sha256(utf8ToBytes(text)));
}

export function canonicalHash(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}

/** SHA-256 über Bytes (Blob-Store, ADR-0016). */
export function sha256HexBytes(bytes: Uint8Array): string {
  return bytesToHex(sha256(bytes));
}
