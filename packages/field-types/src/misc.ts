import { ok, type Result } from '@forge/foundation';
import { BOOL_OPS, MULTI_OPS, ORDERED_OPS, TEXT_OPS, binaryCompare, defineType, invalid, isBlank, nullable, textRules } from './base.ts';
import type { FieldSpec, FieldType, FieldTypeModule, FilterOperator } from './types.ts';
import { dateTimeFormat } from './intl-cache.ts';

const TRUE = new Set(['true', 'ja', 'yes', 'wahr', 'x', '1', '✓']);
const FALSE = new Set(['false', 'nein', 'no', 'falsch', '0']);

export const boolean = defineType({
  type: 'boolean',
  sqlColumn: () => ({ sqlType: 'INTEGER', check: (c) => `${c} IN (0, 1)` }),
  parse(input) {
    if (typeof input === 'boolean') return ok(input);
    if (isBlank(input)) return ok(null);
    if (input === 1 || input === 0) return ok(input === 1);
    const s = typeof input === 'string' ? input.trim().toLowerCase() : '';
    if (TRUE.has(s)) return ok(true);
    if (FALSE.has(s)) return ok(false);
    return invalid('boolean', `Ja/Nein erwartet: „${String(input)}“`);
  },
  toSql: (v) => (v === null ? null : v ? 1 : 0),
  fromSql: (v) => (v === null || v === undefined ? ok(null) : v === 1 || v === 1n ? ok(true) : v === 0 || v === 0n ? ok(false) : invalid('sql', '0 oder 1 erwartet')),
  toJson: (v) => (v === null ? null : (v as boolean)),
  fromJson: (v) => (v === null || v === undefined ? ok(null) : typeof v === 'boolean' ? ok(v) : invalid('json', 'true/false erwartet')),
  format: (v) => (v === null ? '' : v ? 'Ja' : 'Nein'),
  compare: (a, b) => Number(a) - Number(b),
  operators: BOOL_OPS,
});

const strFromSql = (v: unknown) => nullable(v, (x) => (typeof x === 'string' ? ok(x) : invalid('sql', 'Text erwartet')));

export const email = defineType({
  type: 'email',
  sqlColumn: () => ({ sqlType: 'TEXT' }),
  parse(input) {
    if (isBlank(input)) return ok(null);
    if (typeof input !== 'string') return invalid('type', 'E-Mail-Adresse erwartet');
    const s = input.trim().replace(/^mailto:/i, '');
    const at = s.lastIndexOf('@');
    if (at < 1 || s.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) return invalid('email', `Ungültige E-Mail-Adresse: „${input}“`);
    return ok(`${s.slice(0, at)}@${s.slice(at + 1).toLowerCase()}`);
  },
  validate: (v, spec) => textRules(v as string, spec),
  toSql: (v) => (v === null ? null : (v as string)),
  fromSql: strFromSql,
  format: (v) => (v === null ? '' : (v as string)),
  compare: (a, b) => binaryCompare(a as string, b as string),
  operators: TEXT_OPS,
});

export const phone = defineType({
  type: 'phone',
  sqlColumn: () => ({ sqlType: 'TEXT' }),
  parse(input) {
    if (isBlank(input)) return ok(null);
    if (typeof input !== 'string' && typeof input !== 'number') return invalid('type', 'Telefonnummer erwartet');
    let s = String(input).trim().replace(/^tel:/i, '').replace(/[\s()./-]/g, '');
    if (s.startsWith('00')) s = `+${s.slice(2)}`;
    if (!/^\+?\d{3,20}$/.test(s)) return invalid('phone', `Ungültige Telefonnummer: „${String(input)}“`);
    return ok(s);
  },
  toSql: (v) => (v === null ? null : (v as string)),
  fromSql: strFromSql,
  format: (v) => (v === null ? '' : (v as string)),
  compare: (a, b) => binaryCompare(a as string, b as string),
  operators: TEXT_OPS,
});

/** Nur http(s)-Adressen; andere Schemata (javascript:, data:) werden abgelehnt (Sicherheitskonzept T1). */
export const url = defineType({
  type: 'url',
  sqlColumn: () => ({ sqlType: 'TEXT' }),
  parse(input) {
    if (isBlank(input)) return ok(null);
    if (typeof input !== 'string') return invalid('type', 'Adresse erwartet');
    let s = input.trim();
    if (!/^[a-z][a-z0-9+.-]*:/i.test(s) && /^[\w-]+(\.[\w-]+)+([/:?#]|$)/.test(s)) s = `https://${s}`;
    let u: URL;
    try {
      u = new URL(s);
    } catch {
      return invalid('url', `Ungültige Adresse: „${input}“`);
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return invalid('url_scheme', 'Nur http- und https-Adressen sind erlaubt');
    return ok(u.href);
  },
  validate: (v, spec) => textRules(v as string, spec),
  toSql: (v) => (v === null ? null : (v as string)),
  fromSql: strFromSql,
  format: (v) => (v === null ? '' : (v as string)),
  compare: (a, b) => binaryCompare(a as string, b as string),
  operators: TEXT_OPS,
});

/** Systemfelder: Werte stammen aus den Systemspalten `_created_at` / `_updated_at`. */
const systemTimestamp = (type: 'created_at' | 'updated_at') =>
  defineType({
    type,
    system: true,
    sqlColumn: () => null,
    parse: () => invalid('readonly', 'Systemfeld ist nicht schreibbar'),
    toSql: (v) => (v === null ? null : (v as string)),
    fromSql: strFromSql,
    format: (v, _s, ctx) =>
      v === null ? '' : dateTimeFormat(ctx.locale, { dateStyle: 'medium', timeStyle: 'short', ...(ctx.timeZone ? { timeZone: ctx.timeZone } : {}) }).format(new Date(v as string)),
    compare: (a, b) => binaryCompare(a as string, b as string),
    operators: ORDERED_OPS,
  });
export const createdAt = systemTimestamp('created_at');
export const updatedAt = systemTimestamp('updated_at');

/** Typen, deren Speicherformat feststeht (docs/architecture/03 §4), deren Bearbeitung aber erst später kommt (Version laut Doku 11, ADR-0056). */
export function notYetSupported(type: FieldType, column: ReturnType<FieldTypeModule['sqlColumn']>, planned: string): FieldTypeModule {
  return defineType({
    type,
    supported: false,
    system: type === 'formula' || type === 'rollup' || type === 'autonumber',
    sqlColumn: () => column,
    parse: () => invalid('unsupported', `Feldtyp ${type} wird noch nicht unterstützt (geplant ${planned})`),
    toSql: () => null,
    fromSql: (v) => (v === null || v === undefined ? ok(null) : typeof v === 'string' || typeof v === 'number' ? ok(v) : invalid('sql', 'Unerwarteter Wert')),
    format: (v) => (v === null ? '' : String(v)),
    compare: (a, b) => binaryCompare(String(a), String(b)),
    operators: ['is_empty', 'is_not_empty'],
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Verknüpfung (n:1 bzw. 1:1): kanonischer Wert = ID des Zieldatensatzes (UUID).
 * Ob der Zieldatensatz existiert und lebt, prüft die Data Engine; die Anzeige (Primärfeld des Ziels) löst die UI auf.
 */
/** n:m-Verknüpfung (ADR-0057): `options.multiple` – Wert ist eine sortierte, eindeutige Liste von Datensatz-IDs. */
export const isMultiReference = (spec: FieldSpec): boolean => spec.type === 'reference' && spec.options?.multiple === true;
const idSet = (ids: Iterable<string>): string[] => [...new Set(ids)].sort(binaryCompare);

function parseIds(input: unknown): Result<string[] | null> {
  const tokens = Array.isArray(input) ? input : typeof input === 'string' ? input.split(/[;,\n]/) : null;
  if (!tokens) return invalid('reference', 'Liste verknüpfter Datensätze erwartet');
  const ids: string[] = [];
  for (const t of tokens) {
    if (typeof t !== 'string') return invalid('reference', 'Verknüpfter Datensatz ungültig');
    const id = t.trim().toLowerCase();
    if (!id) continue;
    if (!UUID.test(id)) return invalid('reference', 'Verknüpfter Datensatz ungültig');
    ids.push(id);
  }
  return ok(ids.length ? idSet(ids) : null);
}

export const reference = defineType({
  type: 'reference',
  sqlColumn: () => ({ sqlType: 'TEXT' }),
  validateOptions: (spec) => {
    const out = typeof spec.options?.relationId === 'string' ? [] : [{ code: 'options.relation', message: 'Beziehung fehlt' }];
    if (spec.options?.multiple !== undefined && typeof spec.options.multiple !== 'boolean') out.push({ code: 'options.multiple', message: 'multiple muss true oder false sein' });
    return out;
  },
  parse(input, spec) {
    if (isBlank(input) || (Array.isArray(input) && !input.length)) return ok(null);
    if (isMultiReference(spec)) return parseIds(input);
    if (typeof input !== 'string' || !UUID.test(input.trim().toLowerCase())) return invalid('reference', 'Verknüpfter Datensatz ungültig');
    return ok(input.trim().toLowerCase());
  },
  // n:m: JSON-Liste (Journal, Export, Vergleich); gespeichert wird in der Verknüpfungstabelle
  toSql: (v, spec) => (v === null ? null : isMultiReference(spec) ? JSON.stringify(idSet(v as readonly string[])) : (v as string)),
  fromSql(v, spec) {
    if (!isMultiReference(spec)) return nullable(v, (x) => (typeof x === 'string' ? ok(x) : invalid('sql', 'Datensatz-ID erwartet')));
    if (v === null || v === undefined) return ok(null);
    let arr: unknown;
    try {
      arr = typeof v === 'string' ? JSON.parse(v) : Array.isArray(v) ? v : null;
    } catch {
      arr = null;
    }
    if (!Array.isArray(arr)) return invalid('sql', 'Liste von Datensatz-IDs erwartet');
    return parseIds(arr);
  },
  toJson: (v, spec) => (v === null ? null : isMultiReference(spec) ? idSet(v as readonly string[]) : (v as string)),
  fromJson(v, spec) {
    if (isMultiReference(spec)) return v === null || v === undefined ? ok(null) : Array.isArray(v) ? parseIds(v) : invalid('reference', 'Liste von Datensatz-IDs erwartet');
    return nullable(v, (x) => (typeof x === 'string' ? ok(x) : invalid('sql', 'Datensatz-ID erwartet')));
  },
  format: (v) => (v === null ? '' : Array.isArray(v) ? v.join(', ') : (v as string)),
  compare: (a, b) => binaryCompare(Array.isArray(a) ? a.join(',') : (a as string), Array.isArray(b) ? b.join(',') : (b as string)),
  operators: ['eq', 'neq', 'in', 'nin', 'is_empty', 'is_not_empty'],
});

/** Operatoren eines Felds – n:m-Verknüpfungen filtern wie Mehrfachauswahlen (enthält eine/alle, leer). */
export function fieldOperators(module: FieldTypeModule, spec: FieldSpec): readonly FilterOperator[] {
  if (spec.type === 'rollup' && spec.options?.resultType === 'boolean') return BOOL_OPS; // ADR-0087
  return isMultiReference(spec) ? MULTI_OPS : module.operators;
}
