import {
  decimalFromNumber,
  formatDecimal,
  formatLocalizedDecimal,
  ok,
  numberSymbols,
  parseDecimal,
  divRound,
  unitsFromSql,
  unitsToSql,
  type Result,
} from '@forge/foundation';
import { ORDERED_OPS, defineType, invalid, isBlank, issue } from './base.ts';
import type { CanonicalValue, FieldSpec, ParseContext, ValueIssue } from './types.ts';
import { numberFormat } from './intl-cache.ts';

const scaleOf = (spec: FieldSpec, fallback: number): number => (typeof spec.options?.scale === 'number' ? spec.options.scale : fallback);

/** Nachkommastellen je Währung (ISO 4217); Standard 2. */
export function currencyScale(currency: string): number {
  try {
    return numberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/**
 * Zahleneingabe nach klarer Regel (Locale z. B. de-DE: Dezimal „,“, Gruppe „.“):
 * 1. Enthält die Eingabe das Dezimaltrennzeichen der Locale → lokalisiert lesen („1.234,5“).
 * 2. Sonst: exakte Dreiergruppen mit dem Gruppentrennzeichen → Tausender („1.234“ = 1234).
 * 3. Sonst: ein einzelnes „.“ oder „,“ ist das Dezimaltrennzeichen („12.5“ = 12,5; iPhone-Tastatur, Import).
 */
export function parseNumberText(input: string, scale: number, locale: string): Result<bigint> {
  const { decimal, group } = numberSymbols(locale);
  const s = input.trim().replace(/[\s\u00a0\u202f']/g, '');
  const g = group.replace(/[\s\u00a0\u202f]/g, '');
  let canonical: string;
  if (s.includes(decimal) && (decimal !== '.' || (g !== '' && s.includes(g)))) {
    canonical = (g ? s.split(g).join('') : s).replace(decimal, '.');
  } else if (g && new RegExp(`^[+-]?\\d{1,3}(${g.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\d{3})+$`).test(s)) {
    canonical = s.split(g).join('');
  } else {
    canonical = s.replace(',', '.');
  }
  const r = parseDecimal(canonical, scale);
  if (r.ok) return r;
  return r.error.code === 'decimal.precision'
    ? invalid('precision', `Höchstens ${scale} Nachkommastellen`)
    : r.error.code === 'decimal.range'
      ? invalid('range', 'Zahl zu groß')
      : invalid('number', `Keine gültige Zahl: „${input}“`);
}

function parseNumberInput(input: unknown, scale: number, ctx: ParseContext): Result<bigint> {
  if (typeof input === 'bigint') return parseDecimal(input.toString(), scale);
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return invalid('number', 'Keine gültige Zahl');
    const r = decimalFromNumber(input, scale, 'reject');
    return r.ok ? r : invalid('precision', `Höchstens ${scale} Nachkommastellen`);
  }
  if (typeof input !== 'string') return invalid('type', 'Zahl erwartet');
  return parseNumberText(input, scale, ctx.locale);
}

function rangeRules(units: bigint, scale: number, spec: FieldSpec, toUnits = (n: number) => decimalFromNumber(n, scale)): ValueIssue[] {
  const v = spec.validation;
  if (!v) return [];
  const out: ValueIssue[] = [];
  if (v.min !== undefined) {
    const m = toUnits(v.min);
    if (m.ok && units < m.value) out.push(issue('min', v.message ?? `Mindestens ${v.min}`));
  }
  if (v.max !== undefined) {
    const m = toUnits(v.max);
    if (m.ok && units > m.value) out.push(issue('max', v.message ?? `Höchstens ${v.max}`));
  }
  return out;
}

const scaleIssue = (spec: FieldSpec): ValueIssue[] => {
  const s = spec.options?.scale;
  return s !== undefined && (!Number.isInteger(s) || s < 0 || s > 12) ? [{ code: 'options.scale', message: 'Skala muss 0–12 sein' }] : [];
};

const cmpBig = (a: CanonicalValue, b: CanonicalValue) => ((a as bigint) < (b as bigint) ? -1 : (a as bigint) > (b as bigint) ? 1 : 0);
const fromSqlUnits = (v: unknown): Result<CanonicalValue | null> => (v === null || v === undefined ? ok(null) : unitsFromSql(v));
const fromJsonDecimal = (scale: number) => (v: unknown): Result<CanonicalValue | null> =>
  v === null || v === undefined ? ok(null) : typeof v === 'string' ? parseDecimal(v, scale) : invalid('json', 'Dezimalwert als Text erwartet');

export const integer = defineType({
  type: 'integer',
  sqlColumn: () => ({ sqlType: 'INTEGER' }),
  parse(input, _spec, ctx) {
    if (isBlank(input)) return ok(null);
    const r = parseNumberInput(input, 0, ctx);
    if (!r.ok) return r.error.code === 'value.precision' ? invalid('integer', 'Ganzzahl erwartet') : r;
    if (r.value > BigInt(Number.MAX_SAFE_INTEGER) || r.value < BigInt(Number.MIN_SAFE_INTEGER)) return invalid('range', 'Ganzzahl außerhalb von ±2^53');
    return ok(Number(r.value));
  },
  validate: (v, spec) => rangeRules(BigInt(v as number), 0, spec),
  toSql: (v) => (v === null ? null : (v as number)),
  fromSql(v) {
    if (v === null || v === undefined) return ok(null);
    if (typeof v === 'number' && Number.isSafeInteger(v)) return ok(v);
    if (typeof v === 'bigint' && v <= BigInt(Number.MAX_SAFE_INTEGER) && v >= BigInt(Number.MIN_SAFE_INTEGER)) return ok(Number(v));
    return invalid('sql', 'Ganzzahl (±2^53) erwartet');
  },
  format: (v, _s, ctx) => (v === null ? '' : formatLocalizedDecimal(BigInt(v as number), 0, ctx.locale)),
  compare: (a, b) => (a as number) - (b as number),
  operators: ORDERED_OPS,
});

export const decimal = defineType({
  type: 'decimal',
  sqlColumn: () => ({ sqlType: 'INTEGER' }),
  validateOptions: (spec) => (spec.options?.scale === undefined ? [{ code: 'options.scale', message: 'Skala fehlt' }] : scaleIssue(spec)),
  parse: (input, spec, ctx) => (isBlank(input) ? ok(null) : parseNumberInput(input, scaleOf(spec, 2), ctx)),
  validate: (v, spec) => rangeRules(v as bigint, scaleOf(spec, 2), spec),
  toSql: (v) => (v === null ? null : unitsToSql(v as bigint)),
  fromSql: fromSqlUnits,
  toJson: (v, spec) => (v === null ? null : formatDecimal(v as bigint, scaleOf(spec, 2))),
  fromJson: (v, spec) => fromJsonDecimal(scaleOf(spec, 2))(v),
  format: (v, spec, ctx) => (v === null ? '' : formatLocalizedDecimal(v as bigint, scaleOf(spec, 2), ctx.locale)),
  compare: cmpBig,
  operators: ORDERED_OPS,
});

/** ISO-4217-Codes, die die Laufzeitumgebung kennt (Intl.supportedValuesOf: Node ≥ 18, Safari ≥ 15.4). */
const KNOWN_CURRENCIES: ReadonlySet<string> = new Set(
  typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('currency') : ['EUR', 'USD', 'GBP', 'CHF', 'JPY'],
);

const currencyCode = (spec: FieldSpec): string => (typeof spec.options?.currency === 'string' ? spec.options.currency : 'EUR');
const currencyScaleOf = (spec: FieldSpec): number => scaleOf(spec, currencyScale(currencyCode(spec)));

export const currency = defineType({
  type: 'currency',
  sqlColumn: () => ({ sqlType: 'INTEGER' }),
  validateOptions(spec) {
    const c = spec.options?.currency;
    if (typeof c !== 'string' || !/^[A-Z]{3}$/.test(c)) return [{ code: 'options.currency', message: 'Währungscode (ISO 4217) fehlt' }];
    if (!KNOWN_CURRENCIES.has(c)) return [{ code: 'options.currency', message: `Unbekannte Währung ${c}` }];
    return scaleIssue(spec);
  },
  parse(input, spec, ctx) {
    if (isBlank(input)) return ok(null);
    const cleaned = typeof input === 'string' ? input.replace(/[^\d.,+\-\s'eE]/g, '').trim() : input;
    return parseNumberInput(cleaned, currencyScaleOf(spec), ctx);
  },
  validate: (v, spec) => rangeRules(v as bigint, currencyScaleOf(spec), spec),
  toSql: (v) => (v === null ? null : unitsToSql(v as bigint)),
  fromSql: fromSqlUnits,
  toJson: (v, spec) => (v === null ? null : formatDecimal(v as bigint, currencyScaleOf(spec))),
  fromJson: (v, spec) => fromJsonDecimal(currencyScaleOf(spec))(v),
  format(v, spec, ctx) {
    if (v === null) return '';
    const parts = numberFormat(ctx.locale, { style: 'currency', currency: currencyCode(spec) }).formatToParts(1);
    const symbol = parts.find((p) => p.type === 'currency')?.value ?? currencyCode(spec);
    const amount = formatLocalizedDecimal(v as bigint, currencyScaleOf(spec), ctx.locale);
    const symbolFirst = parts.findIndex((p) => p.type === 'currency') < parts.findIndex((p) => p.type === 'integer');
    return symbolFirst ? `${symbol}${amount}`.replace(`${symbol}-`, `-${symbol}`) : `${amount}\u00a0${symbol}`;
  },
  compare: cmpBig,
  operators: ORDERED_OPS,
});

/**
 * Prozent: gespeichert wird der ANTEIL (0,155 = 15,5 %) als skalierte Ganzzahl mit `scale` Nachkommastellen.
 * Eingabe, Anzeige und `validation.min/max` verwenden PROZENTPUNKTE (15,5).
 */
export const percent = defineType({
  type: 'percent',
  sqlColumn: () => ({ sqlType: 'INTEGER' }),
  validateOptions: (spec) => (spec.options?.scale === undefined ? [{ code: 'options.scale', message: 'Skala fehlt' }] : scaleIssue(spec)),
  parse(input, spec, ctx) {
    if (isBlank(input)) return ok(null);
    const cleaned = typeof input === 'string' ? input.replace(/%/g, '').trim() : input;
    const pts = parseNumberInput(cleaned, scaleOf(spec, 4), ctx);
    if (!pts.ok) return pts;
    const r = divRound(pts.value, 100n, 'reject');
    return r.ok ? r : invalid('precision', 'Zu viele Nachkommastellen für dieses Prozentfeld');
  },
  validate: (v, spec) => rangeRules((v as bigint) * 100n, scaleOf(spec, 4), spec),
  toSql: (v) => (v === null ? null : unitsToSql(v as bigint)),
  fromSql: fromSqlUnits,
  toJson: (v, spec) => (v === null ? null : formatDecimal(v as bigint, scaleOf(spec, 4))),
  fromJson: (v, spec) => fromJsonDecimal(scaleOf(spec, 4))(v),
  format: (v, spec, ctx) => (v === null ? '' : `${formatLocalizedDecimal((v as bigint) * 100n, scaleOf(spec, 4), ctx.locale, 0)}\u00a0%`),
  compare: cmpBig,
  operators: ORDERED_OPS,
});
