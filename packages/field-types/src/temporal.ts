import { ok } from '@forge/foundation';
import { ORDERED_OPS, binaryCompare, defineType, invalid, isBlank, nullable } from './base.ts';
import { dateTimeFormat } from './intl-cache.ts';

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** Gültiges Kalenderdatum (proleptischer Gregorianischer Kalender, Jahr 1–9999). */
function validDate(y: number, m: number, d: number): boolean {
  if (y < 1 || y > 9999 || m < 1 || m > 12 || d < 1) return false;
  const dt = new Date(Date.UTC(2000, m - 1, d));
  dt.setUTCFullYear(y);
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function parseDateText(s: string): string | null {
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return validDate(+m[1]!, +m[2]!, +m[3]!) ? s : null;
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s);
  if (m && validDate(+m[3]!, +m[2]!, +m[1]!)) return `${m[3]}-${pad(+m[2]!)}-${pad(+m[1]!)}`;
  return null;
}

const DATE_CANON = /^\d{4}-\d{2}-\d{2}$/;
const TIME_CANON = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const DATETIME_CANON = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export const date = defineType({
  type: 'date',
  sqlColumn: () => ({ sqlType: 'TEXT' }),
  parse(input) {
    if (isBlank(input)) return ok(null);
    if (typeof input !== 'string') return invalid('type', 'Datum als Text erwartet (JJJJ-MM-TT oder TT.MM.JJJJ)');
    const d = parseDateText(input.trim());
    return d ? ok(d) : invalid('date', `Ungültiges Datum: „${input}“`);
  },
  toSql: (v) => (v === null ? null : (v as string)),
  fromSql: (v) => nullable(v, (x) => (typeof x === 'string' && DATE_CANON.test(x) && parseDateText(x) ? ok(x) : invalid('sql', 'Datum JJJJ-MM-TT erwartet'))),
  format(v, _s, ctx) {
    if (v === null) return '';
    const [y, m, d] = (v as string).split('-').map(Number);
    const dt = new Date(Date.UTC(2000, m! - 1, d!));
    dt.setUTCFullYear(y!);
    return dateTimeFormat(ctx.locale, { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(dt);
  },
  compare: (a, b) => binaryCompare(a as string, b as string),
  operators: ORDERED_OPS,
});

export const time = defineType({
  type: 'time',
  sqlColumn: () => ({ sqlType: 'TEXT' }),
  parse(input) {
    if (isBlank(input)) return ok(null);
    if (typeof input !== 'string') return invalid('type', 'Uhrzeit als Text erwartet (HH:MM)');
    const m = /^(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?$/.exec(input.trim());
    if (!m || +m[1]! > 23 || +m[2]! > 59 || (m[3] !== undefined && +m[3] > 59)) return invalid('time', `Ungültige Uhrzeit: „${input}“`);
    return ok(`${pad(+m[1]!)}:${m[2]}${m[3] !== undefined ? `:${m[3]}` : ''}`);
  },
  toSql: (v) => (v === null ? null : (v as string)),
  fromSql: (v) => nullable(v, (x) => (typeof x === 'string' && TIME_CANON.test(x) ? ok(x) : invalid('sql', 'Uhrzeit HH:MM[:SS] erwartet'))),
  format: (v) => (v === null ? '' : (v as string)),
  // „08:00“ < „08:00:00“ < „08:00:01“ – Sekunden fehlen = :00, binär trotzdem konsistent mit SQLite.
  compare: (a, b) => binaryCompare(a as string, b as string),
  operators: ORDERED_OPS,
});

/** Zeitpunkte immer in UTC mit Millisekunden (`2026-11-28T12:00:00.000Z`). Eingaben ohne Zeitzone sind mehrdeutig und werden abgelehnt. */
export const datetime = defineType({
  type: 'datetime',
  sqlColumn: () => ({ sqlType: 'TEXT' }),
  validateOptions: (spec) =>
    spec.options?.display !== undefined && !['local', 'utc'].includes(spec.options.display)
      ? [{ code: 'options.display', message: 'display muss local oder utc sein' }]
      : [],
  parse(input) {
    if (isBlank(input)) return ok(null);
    let ms: number;
    if (input instanceof Date) ms = input.getTime();
    else if (typeof input === 'string') {
      const s = input.trim();
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/.test(s) || !parseDateText(s.slice(0, 10))) {
        return invalid('datetime', `Zeitpunkt mit Zeitzone erwartet (ISO 8601): „${input}“`);
      }
      ms = Date.parse(s.replace(/(\.\d{3})\d+/, '$1'));
    } else return invalid('type', 'Zeitpunkt erwartet');
    if (!Number.isFinite(ms)) return invalid('datetime', 'Ungültiger Zeitpunkt');
    const iso = new Date(ms).toISOString();
    return DATETIME_CANON.test(iso) ? ok(iso) : invalid('range', 'Jahr außerhalb 0001–9999');
  },
  toSql: (v) => (v === null ? null : (v as string)),
  fromSql: (v) => nullable(v, (x) => (typeof x === 'string' && DATETIME_CANON.test(x) ? ok(x) : invalid('sql', 'Zeitpunkt (UTC, ISO 8601) erwartet'))),
  format(v, spec, ctx) {
    if (v === null) return '';
    const timeZone = spec.options?.display === 'utc' ? 'UTC' : ctx.timeZone;
    return dateTimeFormat(ctx.locale, { dateStyle: 'medium', timeStyle: 'short', ...(timeZone ? { timeZone } : {}) }).format(new Date(v as string));
  },
  compare: (a, b) => binaryCompare(a as string, b as string),
  operators: ORDERED_OPS,
});
