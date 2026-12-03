/**
 * Exakte Dezimalzahlen als skalierte Ganzzahlen (ADR-0007): Wert = units / 10^scale.
 * Keine Gleitkommaarithmetik für gespeicherte Werte.
 */
import { err, forgeError, ok, type Result } from './result.ts';

export type Rounding = 'half_up' | 'half_even' | 'down' | 'reject';
export const MAX_SCALE = 12;
export const INT64_MIN = -(2n ** 63n);
export const INT64_MAX = 2n ** 63n - 1n;

const pow10 = (n: number): bigint => 10n ** BigInt(n);

function checkScale(scale: number): void {
  if (!Number.isInteger(scale) || scale < 0 || scale > MAX_SCALE) throw new RangeError(`Ungültige Skala ${scale}`);
}

function inInt64(units: bigint): Result<bigint> {
  return units < INT64_MIN || units > INT64_MAX ? err(forgeError('decimal.range', 'Zahl außerhalb des speicherbaren Bereichs (64 Bit)')) : ok(units);
}

/** Teilt mit Rundung. `reject` liefert einen Fehler, wenn ein Rest bleibt. */
export function divRound(n: bigint, d: bigint, mode: Rounding): Result<bigint> {
  if (d === 0n) return err(forgeError('decimal.div_zero', 'Division durch null'));
  const sign = (n < 0n) !== (d < 0n) ? -1n : 1n;
  const an = n < 0n ? -n : n;
  const ad = d < 0n ? -d : d;
  let q = an / ad;
  const r = an % ad;
  if (r !== 0n) {
    if (mode === 'reject') return err(forgeError('decimal.precision', 'Zu viele Nachkommastellen'));
    const twice = r * 2n;
    if (mode === 'half_up' && twice >= ad) q += 1n;
    if (mode === 'half_even' && (twice > ad || (twice === ad && q % 2n === 1n))) q += 1n;
  }
  return ok(sign * q);
}

/**
 * Liest eine kanonische Dezimalzahl (`-1234.56`, auch `1e3`) exakt ein.
 * Tausendertrennzeichen oder Komma sind hier NICHT erlaubt – Lokalisierung erledigt `parseLocalizedDecimal`.
 */
export function parseDecimal(input: string, scale: number, rounding: Rounding = 'reject'): Result<bigint> {
  checkScale(scale);
  const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d{1,4}))?$/.exec(input.trim());
  if (!m || (m[2] === '' && (m[3] ?? '') === '')) return err(forgeError('decimal.syntax', `Keine gültige Zahl: „${input}“`));
  const digits = BigInt(`${m[2] || '0'}${m[3] ?? ''}`);
  const exp = Number(m[4] ?? 0) - (m[3]?.length ?? 0) + scale;
  let units: bigint;
  if (exp >= 0) units = digits * pow10(exp);
  else {
    const r = divRound(digits, pow10(-exp), rounding);
    if (!r.ok) return r;
    units = r.value;
  }
  return inInt64(m[1] === '-' ? -units : units);
}

/** Kanonische Textform ohne Exponent, mit genau `scale` Nachkommastellen. */
export function formatDecimal(units: bigint, scale: number): string {
  checkScale(scale);
  const neg = units < 0n;
  const s = (neg ? -units : units).toString().padStart(scale + 1, '0');
  const int = s.slice(0, s.length - scale);
  const frac = scale ? `.${s.slice(-scale)}` : '';
  return `${neg ? '-' : ''}${int}${frac}`;
}

/** Ändert die Skala; beim Verkleinern wird nach `rounding` gerundet. */
export function rescale(units: bigint, from: number, to: number, rounding: Rounding = 'reject'): Result<bigint> {
  checkScale(from);
  checkScale(to);
  if (to >= from) return inInt64(units * pow10(to - from));
  return divRound(units, pow10(from - to), rounding);
}

/** Exakte Umwandlung einer JS-Zahl (z. B. aus `validation.min`) über ihre kürzeste Dezimaldarstellung. */
export function decimalFromNumber(n: number, scale: number, rounding: Rounding = 'half_up'): Result<bigint> {
  if (!Number.isFinite(n)) return err(forgeError('decimal.syntax', 'Keine endliche Zahl'));
  return parseDecimal(String(n), scale, rounding);
}

export interface NumberSymbols {
  decimal: string;
  group: string;
}

/** Ermittelt Dezimal- und Gruppentrennzeichen einer Locale über Intl. */
const SYMBOLS = new Map<string, NumberSymbols>();

/** Dezimal- und Gruppenzeichen des Gebietsschemas – zwischengespeichert (Intl-Formatierer sind teuer, Stufe S1). */
export function numberSymbols(locale: string): NumberSymbols {
  const hit = SYMBOLS.get(locale);
  if (hit) return hit;
  const parts = new Intl.NumberFormat(locale).formatToParts(12345.6);
  const sym = {
    decimal: parts.find((p) => p.type === 'decimal')?.value ?? '.',
    group: parts.find((p) => p.type === 'group')?.value ?? ',',
  };
  if (SYMBOLS.size < 50) SYMBOLS.set(locale, sym);
  return sym;
}

/** Formatiert lokalisiert, exakt (ohne Umweg über Gleitkomma). */
export function formatLocalizedDecimal(units: bigint, scale: number, locale: string, minFraction = scale): string {
  const { decimal, group } = numberSymbols(locale);
  const [intPart, fracPart = ''] = formatDecimal(units, scale).split('.');
  const neg = intPart!.startsWith('-');
  const digits = neg ? intPart!.slice(1) : intPart!;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, group);
  let frac = fracPart;
  while (frac.length > minFraction && frac.endsWith('0')) frac = frac.slice(0, -1);
  return `${neg ? '-' : ''}${grouped}${frac ? decimal + frac : ''}`;
}

/** Liest eine lokalisierte Eingabe (z. B. „1.234,56“ in de-DE). Gruppentrennzeichen sind optional. */
export function parseLocalizedDecimal(input: string, scale: number, locale: string, rounding: Rounding = 'reject'): Result<bigint> {
  const { decimal, group } = numberSymbols(locale);
  const cleaned = input
    .trim()
    .replace(/[\s\u00a0\u202f]/g, '')
    .split(group === '\u00a0' || group === '\u202f' ? ' ' : group)
    .join('')
    .replace(decimal, '.');
  return parseDecimal(cleaned, scale, rounding);
}

/** BigInt ↔ SQLite-Wert: innerhalb von ±2^53 als number, sonst als bigint (beides bindet SQLite-WASM exakt). */
export function unitsToSql(units: bigint): number | bigint {
  return units >= BigInt(Number.MIN_SAFE_INTEGER) && units <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(units) : units;
}

export function unitsFromSql(v: unknown): Result<bigint> {
  if (typeof v === 'bigint') return ok(v);
  if (typeof v === 'number' && Number.isSafeInteger(v)) return ok(BigInt(v));
  return err(forgeError('decimal.sql', `Unerwarteter SQL-Wert für Dezimalzahl: ${String(v)}`));
}
