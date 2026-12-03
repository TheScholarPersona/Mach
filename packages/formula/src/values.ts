/**
 * Laufzeitwerte der Formelsprache und exakte Dezimalarithmetik (ADR-0007): Zahl = units / 10^scale (BigInt).
 * Leere Werte (null) breiten sich in Arithmetik aus; Aggregatfunktionen überspringen sie.
 */
import { divRound, formatDecimal, parseDecimal, rescale } from '@forge/foundation';

export type FVal =
  | null
  | { k: 'num'; u: bigint; s: number }
  | { k: 'text'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'date'; v: string }
  | { k: 'list'; items: FVal[] };

export type ErrorCode = '#DIV/0!' | '#TYP!' | '#WERT!' | '#LIMIT!' | '#BEZUG!';

export class FormulaError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'FormulaError';
  }
}

export const MAX_SCALE = 12;
export const num = (u: bigint, s: number): FVal => normalize({ k: 'num', u, s });
export const text = (v: string): FVal => ({ k: 'text', v });
export const bool = (v: boolean): FVal => ({ k: 'bool', v });

/** Entfernt überflüssige Nachkommanullen (kanonische Darstellung). */
function normalize(n: { k: 'num'; u: bigint; s: number }): FVal {
  let { u, s } = n;
  while (s > 0 && u % 10n === 0n) {
    u /= 10n;
    s--;
  }
  return { k: 'num', u, s };
}

export function numFromString(v: string): FVal {
  const dot = v.indexOf('.');
  const s = dot < 0 ? 0 : Math.min(v.length - dot - 1, MAX_SCALE);
  const r = parseDecimal(v, s, 'half_even');
  if (!r.ok) throw new FormulaError('#WERT!', `Ungültige Zahl ${v}`);
  return num(r.value, s);
}

const align = (a: { u: bigint; s: number }, b: { u: bigint; s: number }) => {
  const s = Math.max(a.s, b.s);
  return { s, a: a.u * 10n ** BigInt(s - a.s), b: b.u * 10n ** BigInt(s - b.s) };
};

export function asNum(v: FVal, what: string): { u: bigint; s: number } {
  if (v && v.k === 'num') return v;
  if (v && v.k === 'bool') return { u: v.v ? 1n : 0n, s: 0 };
  throw new FormulaError('#TYP!', `${what}: Zahl erwartet`);
}

export function add(a: FVal, b: FVal, sign: 1n | -1n): FVal {
  if (a === null || b === null) return null;
  const x = align(asNum(a, 'Rechnung'), asNum(b, 'Rechnung'));
  return num(x.a + sign * x.b, x.s);
}

function capScale(u: bigint, s: number): FVal {
  if (s <= MAX_SCALE) return num(u, s);
  const r = rescale(u, s, MAX_SCALE, 'half_even');
  return num(r.ok ? r.value : 0n, MAX_SCALE);
}

export function mul(a: FVal, b: FVal): FVal {
  if (a === null || b === null) return null;
  const x = asNum(a, 'Rechnung');
  const y = asNum(b, 'Rechnung');
  return capScale(x.u * y.u, x.s + y.s);
}

export function div(a: FVal, b: FVal): FVal {
  if (a === null || b === null) return null;
  const x = asNum(a, 'Rechnung');
  const y = asNum(b, 'Rechnung');
  if (y.u === 0n) throw new FormulaError('#DIV/0!', 'Division durch null');
  // Ergebnis mit MAX_SCALE Nachkommastellen: x/y = (x.u·10^(MAX+y.s−x.s)) / y.u
  const shift = MAX_SCALE + y.s - x.s;
  const n = shift >= 0 ? x.u * 10n ** BigInt(shift) : x.u;
  const d = shift >= 0 ? y.u : y.u * 10n ** BigInt(-shift);
  const q = divRound(n, d, 'half_even');
  return num(q.ok ? q.value : 0n, MAX_SCALE);
}

export function roundTo(a: FVal, digits: number): FVal {
  if (a === null) return null;
  const x = asNum(a, 'RUNDEN');
  const d = Math.max(0, Math.min(MAX_SCALE, Math.trunc(digits)));
  if (x.s <= d) return num(x.u, x.s);
  const r = rescale(x.u, x.s, d, 'half_up');
  return num(r.ok ? r.value : 0n, d);
}

export function compare(a: FVal, b: FVal): number {
  if (a === null || b === null) throw new FormulaError('#WERT!', 'Vergleich mit leerem Wert');
  if (a.k === 'num' || b.k === 'num') {
    const x = align(asNum(a, 'Vergleich'), asNum(b, 'Vergleich'));
    return x.a < x.b ? -1 : x.a > x.b ? 1 : 0;
  }
  if (a.k !== b.k || a.k === 'list') throw new FormulaError('#TYP!', 'Vergleich unterschiedlicher Typen');
  const x = (a as { v: string | boolean }).v;
  const y = (b as { v: string | boolean }).v;
  return x < y ? -1 : x > y ? 1 : 0;
}

export function truthy(v: FVal): boolean {
  if (v === null) return false;
  if (v.k === 'bool') return v.v;
  if (v.k === 'num') return v.u !== 0n;
  if (v.k === 'text') return v.v !== '';
  if (v.k === 'list') return v.items.length > 0;
  return true;
}

export function toText(v: FVal): string {
  if (v === null) return '';
  switch (v.k) {
    case 'text':
    case 'date':
      return v.v;
    case 'bool':
      return v.v ? 'WAHR' : 'FALSCH';
    case 'num':
      return formatDecimal(v.u, v.s);
    case 'list':
      return v.items.map(toText).filter(Boolean).join(', ');
  }
}

/** Datumsrechnung über UTC-Tage (ohne Zeitzonenfehler). */
export function dateToDays(v: string): number {
  return Math.floor(Date.UTC(+v.slice(0, 4), +v.slice(5, 7) - 1, +v.slice(8, 10)) / 86_400_000);
}
export function daysToDate(days: number): string {
  return new Date(days * 86_400_000).toISOString().slice(0, 10);
}
