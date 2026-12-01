/**
 * Relative Datumswerte in Filtern (Lücke aus Stufe J, ADR-0034): `{ "rel": "today", "days": -7 }` = heute minus 7 Tage.
 * Erlaubt bei Datumsfeldern mit eq/neq/lt/lte/gt/gte. Aufgelöst wird vor der Abfrage gegen „heute“ in der Zeitzone
 * der Anzeige; gespeichert bleibt die relative Form (eine Ansicht „überfällig“ bleibt so morgen richtig).
 */
import type { Filter } from './types.ts';

export interface RelativeDate {
  rel: 'today';
  /** Tage relativ zu heute (negativ = Vergangenheit), höchstens ±36 500. */
  days?: number;
}

export const RELATIVE_DATE_OPS: readonly string[] = ['eq', 'neq', 'lt', 'lte', 'gt', 'gte'];
const MAX_DAYS = 36_500;

export function isRelativeDate(v: unknown): v is RelativeDate {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  if (o.rel !== 'today') return false;
  if (Object.keys(o).some((k) => k !== 'rel' && k !== 'days')) return false;
  return o.days === undefined || (Number.isInteger(o.days) && Math.abs(o.days as number) <= MAX_DAYS);
}

/** JJJJ-MM-TT + Tage (UTC-Kalenderarithmetik, keine Zeitzonen-Effekte). */
export function addDaysIso(day: string, days: number): string {
  const ms = Date.parse(`${day}T00:00:00Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function resolveRelativeDate(v: RelativeDate, today: string): string {
  return addDaysIso(today, v.days ?? 0);
}

/** Ersetzt relative Datumswerte durch das konkrete Datum (neuer Filter, Original bleibt unverändert). */
export function resolveRelativeDates(f: Filter, today: string): Filter {
  if (f.op === 'and' || f.op === 'or') return { op: f.op, args: (f as { args: Filter[] }).args.map((a) => resolveRelativeDates(a, today)) };
  if (f.op === 'not') return { op: 'not', arg: resolveRelativeDates((f as { arg: Filter }).arg, today) };
  const leaf = f as { op: Filter['op']; field: string; value?: unknown };
  return isRelativeDate(leaf.value) ? ({ ...leaf, value: resolveRelativeDate(leaf.value, today) } as Filter) : f;
}

/** Enthält der Filter relative Werte? (Dann ist das Ergebnis vom Tag abhängig.) */
export function hasRelativeDates(f: Filter | undefined): boolean {
  if (!f) return false;
  if (f.op === 'and' || f.op === 'or') return (f as { args: Filter[] }).args.some(hasRelativeDates);
  if (f.op === 'not') return hasRelativeDates((f as { arg: Filter }).arg);
  return isRelativeDate((f as { value?: unknown }).value);
}

/** Lesbare Form, z. B. „heute“, „heute − 7 Tage“. */
export function relativeDateLabel(v: RelativeDate): string {
  const d = v.days ?? 0;
  if (d === 0) return 'heute';
  if (d === -1) return 'gestern';
  if (d === 1) return 'morgen';
  return `heute ${d < 0 ? '−' : '+'} ${Math.abs(d)} Tage`;
}
