/**
 * Stabile Präfix-IDs für Definitionselemente (ADR-0006), z. B. `fld_3n9v0r2k1a7x5m`.
 * Format: `<präfix>_<[0-9a-z]{10,26}>`; erzeugt werden 14 Zeichen (≈ 72 Bit Zufall).
 */
import type { RandomSource } from './env.ts';
import { cryptoRandom } from './env.ts';

export const ID_PREFIXES = ['wsp', 'app', 'tbl', 'fld', 'opt', 'rel', 'idx', 'viw', 'frm', 'pag', 'dsh', 'wdg', 'aut', 'sec', 'rpt', 'nav', 'dev', 'mig', 'flt', 'tpl', 'htm', 'con', 'hnd'] as const;
export type IdPrefix = (typeof ID_PREFIXES)[number];

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
export const GENERATED_ID_LENGTH = 14;
const ID_PATTERN = /^([a-z]{3})_([0-9a-z]{10,26})$/;

/** Gleichverteilte Zeichen per Rejection-Sampling (kein Modulo-Bias). */
export function randomBase36(length: number, random: RandomSource = cryptoRandom): string {
  let out = '';
  while (out.length < length) {
    for (const b of random.bytes(length * 2)) {
      if (b < 252) out += ALPHABET[b % 36];
      if (out.length === length) break;
    }
  }
  return out;
}

export function newId<P extends IdPrefix>(prefix: P, random: RandomSource = cryptoRandom): `${P}_${string}` {
  return `${prefix}_${randomBase36(GENERATED_ID_LENGTH, random)}`;
}

export function isId(value: unknown, prefix?: IdPrefix): value is string {
  if (typeof value !== 'string') return false;
  const m = ID_PATTERN.exec(value);
  if (!m) return false;
  return prefix === undefined ? (ID_PREFIXES as readonly string[]).includes(m[1]!) : m[1] === prefix;
}

export function idPrefix(id: string): IdPrefix | undefined {
  const p = ID_PATTERN.exec(id)?.[1];
  return p && (ID_PREFIXES as readonly string[]).includes(p) ? (p as IdPrefix) : undefined;
}

/** Lesbarer, änderbarer Bezeichner (`key`), siehe docs/architecture/04-app-definitionsschema.md §2. */
export const KEY_PATTERN = /^[a-z][a-z0-9_]{0,47}$/;

const TRANSLIT: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', Ä: 'ae', Ö: 'oe', Ü: 'ue' };

/** Leitet aus einem Label einen gültigen Key ab und vermeidet Kollisionen mit `taken`. */
export function keyFromLabel(label: string, taken: ReadonlySet<string> = new Set()): string {
  let base = label
    .replace(/[äöüßÄÖÜ]/g, (c) => TRANSLIT[c] ?? c)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!base || !/^[a-z]/.test(base)) base = `f_${base}`.replace(/_+$/, '');
  base = base.slice(0, 44).replace(/_+$/, '');
  let key = base;
  for (let i = 2; taken.has(key); i++) key = `${base}_${i}`;
  return key;
}
