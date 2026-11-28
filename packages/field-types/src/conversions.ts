/**
 * Konvertierungsmatrix für Typänderungen (docs/architecture/08-migrationen.md §3.4).
 * Nicht aufgeführte Kombinationen sind verboten. Die Einstufung ist nominal; das tatsächliche Ergebnis
 * wird pro Wert ermittelt (`convertValue`), damit der Migrationsplaner eine exakte Vorschau zeigen kann.
 *
 * Prozent wird in PROZENTPUNKTEN umgerechnet (15 ↔ 15 %), weil Anwender diese Werte sehen und eingeben.
 */
import { divRound, formatDecimal, ok, rescale, type Result } from '@forge/foundation';
import { fieldType } from './registry.ts';
import type { CanonicalValue, FieldSpec, FieldType, ParseContext } from './types.ts';

export type ConversionClass = 'lossless' | 'lossy';

const L: ConversionClass = 'lossless';
const Y: ConversionClass = 'lossy';
const TEXTUAL = { text: L, long_text: L } as const;
const FROM_TEXT = {
  integer: Y, decimal: Y, currency: Y, percent: Y, date: Y, time: Y, datetime: Y, boolean: Y,
  single_select: Y, multi_select: Y, email: Y, phone: Y, url: Y,
} as const;

export const CONVERSIONS: Partial<Record<FieldType, Partial<Record<FieldType, ConversionClass>>>> = {
  text: { long_text: L, ...FROM_TEXT },
  long_text: { text: Y, ...FROM_TEXT },
  integer: { ...TEXTUAL, decimal: L, currency: L, percent: L },
  decimal: { ...TEXTUAL, decimal: Y, integer: Y, currency: Y, percent: Y },
  currency: { ...TEXTUAL, currency: Y, integer: Y, decimal: Y },
  percent: { ...TEXTUAL, percent: Y, integer: Y, decimal: Y },
  date: { ...TEXTUAL, datetime: L },
  datetime: { ...TEXTUAL, date: Y },
  time: { ...TEXTUAL },
  boolean: { ...TEXTUAL, integer: L },
  single_select: { ...TEXTUAL, multi_select: L, single_select: L },
  multi_select: { ...TEXTUAL, single_select: Y, multi_select: L },
  email: { ...TEXTUAL },
  phone: { ...TEXTUAL },
  url: { ...TEXTUAL },
};

export function conversionClass(from: FieldType, to: FieldType): ConversionClass | null {
  return CONVERSIONS[from]?.[to] ?? null;
}

export type ConversionOutcome =
  | { kind: 'same'; value: CanonicalValue | null }
  | { kind: 'changed'; value: CanonicalValue | null; reason: string }
  | { kind: 'failed'; reason: string };

const NUMERIC = new Set<FieldType>(['integer', 'decimal', 'currency', 'percent']);

/** Zahl in „Anzeigeraum“: (units, scale), Prozent als Prozentpunkte. */
function toDisplayNumber(v: CanonicalValue, spec: FieldSpec): { units: bigint; scale: number } {
  const scale = spec.options?.scale ?? (spec.type === 'currency' ? 2 : spec.type === 'percent' ? 4 : 0);
  switch (spec.type) {
    case 'integer':
      return { units: BigInt(v as number), scale: 0 };
    case 'percent':
      return { units: (v as bigint) * 100n, scale };
    default:
      return { units: v as bigint, scale };
  }
}

function fromDisplayNumber(n: { units: bigint; scale: number }, spec: FieldSpec): Result<{ value: CanonicalValue; exact: boolean }> {
  const target = spec.options?.scale ?? (spec.type === 'currency' ? 2 : spec.type === 'percent' ? 4 : 0);
  const exact = rescale(n.units, n.scale, spec.type === 'integer' ? 0 : target, 'reject');
  const rounded = exact.ok ? exact : rescale(n.units, n.scale, spec.type === 'integer' ? 0 : target, 'half_up');
  if (!rounded.ok) return rounded;
  if (spec.type === 'integer') {
    const v = rounded.value;
    if (v > BigInt(Number.MAX_SAFE_INTEGER) || v < BigInt(Number.MIN_SAFE_INTEGER)) return { ok: false, error: { code: 'value.range', message: 'Zu groß für Ganzzahl' } };
    return ok({ value: Number(v), exact: exact.ok });
  }
  if (spec.type === 'percent') {
    const f = divRound(rounded.value, 100n, 'reject');
    if (f.ok) return ok({ value: f.value, exact: exact.ok });
    const r = divRound(rounded.value, 100n, 'half_up');
    return r.ok ? ok({ value: r.value, exact: false }) : r;
  }
  return ok({ value: rounded.value, exact: exact.ok });
}

/** Neutrale Textform (umkehrbar, locale-unabhängig für Zahlen; Bezeichnungen für Auswahlen). */
export function plainText(v: CanonicalValue, spec: FieldSpec): string {
  if (NUMERIC.has(spec.type)) {
    const n = toDisplayNumber(v, spec);
    return formatDecimal(n.units, n.scale);
  }
  const m = fieldType(spec.type);
  if (spec.type === 'single_select' || spec.type === 'multi_select' || spec.type === 'boolean') return m.format(v, spec, { locale: 'de-DE' });
  return String(v);
}

export function convertValue(value: CanonicalValue | null, from: FieldSpec, to: FieldSpec, ctx: ParseContext): ConversionOutcome {
  if (value === null) return { kind: 'same', value: null };
  if (conversionClass(from.type, to.type) === null) return { kind: 'failed', reason: `Umwandlung ${from.type} → ${to.type} ist nicht erlaubt` };

  if (NUMERIC.has(from.type) && NUMERIC.has(to.type)) {
    const r = fromDisplayNumber(toDisplayNumber(value, from), to);
    if (!r.ok) return { kind: 'failed', reason: r.error.message };
    if (from.type === 'currency' && to.type === 'currency' && from.options?.currency !== to.options?.currency) {
      return { kind: 'changed', value: r.value.value, reason: `Währung ${String(from.options?.currency)} → ${String(to.options?.currency)} ohne Umrechnung` };
    }
    return r.value.exact ? { kind: 'same', value: r.value.value } : { kind: 'changed', value: r.value.value, reason: 'gerundet' };
  }

  if (from.type === 'boolean' && to.type === 'integer') return { kind: 'same', value: value ? 1 : 0 };
  if (from.type === 'date' && to.type === 'datetime') return { kind: 'same', value: `${value as string}T00:00:00.000Z` };
  if (from.type === 'datetime' && to.type === 'date') {
    const s = value as string;
    return s.endsWith('T00:00:00.000Z') ? { kind: 'same', value: s.slice(0, 10) } : { kind: 'changed', value: s.slice(0, 10), reason: 'Uhrzeit entfällt (UTC-Datum)' };
  }
  if (from.type === 'single_select' && to.type === 'multi_select') {
    return convertChoices([value as string], to);
  }
  if (from.type === 'multi_select' && (to.type === 'single_select' || to.type === 'multi_select')) {
    const ids = value as readonly string[];
    if (to.type === 'multi_select') return convertChoices(ids, to);
    const first = convertChoices(ids.slice(0, 1), to);
    if (first.kind === 'failed') return first;
    const v = first.value === null ? null : (first.value as string[])[0]!;
    return ids.length > 1 ? { kind: 'changed', value: v, reason: `${ids.length - 1} weitere Auswahl(en) entfallen` } : { kind: 'same', value: v };
  }
  if (from.type === 'single_select' && to.type === 'single_select') {
    const r = convertChoices([value as string], to);
    return r.kind === 'failed' ? r : { kind: 'same', value: (r.value as string[])[0] ?? null };
  }

  // Allgemeiner Weg über Text: Quelle Text → mit Anwender-Locale lesen; sonst neutrale Textform.
  const textual = from.type === 'text' || from.type === 'long_text';
  const source = textual ? (value as string) : plainText(value, from);
  const parsed = fieldType(to.type).parse(source, to, textual ? { ...ctx, allowArchivedChoices: true } : { ...ctx, locale: 'en-US', allowArchivedChoices: true });
  if (!parsed.ok) return { kind: 'failed', reason: parsed.error.message };
  if (to.type === 'text' || to.type === 'long_text') {
    return parsed.value === source ? { kind: 'same', value: parsed.value } : { kind: 'changed', value: parsed.value, reason: 'Text angepasst (Zeilenumbrüche/Leerraum)' };
  }
  const roundTrip = plainText(parsed.value as CanonicalValue, to);
  return parsed.value !== null && textual && roundTrip !== source.trim()
    ? { kind: 'changed', value: parsed.value, reason: `als „${roundTrip}“ übernommen` }
    : { kind: 'same', value: parsed.value };
}

function convertChoices(ids: readonly string[], to: FieldSpec): ConversionOutcome {
  const known = new Set((to.options?.choices ?? []).map((c) => c.id));
  const missing = ids.filter((id) => !known.has(id));
  if (missing.length) return { kind: 'failed', reason: `Auswahl-IDs fehlen im Ziel: ${missing.join(', ')}` };
  return { kind: 'same', value: ids.length ? [...ids].sort() : null };
}
