import { ok } from '@forge/foundation';
import { currency, decimal, integer, percent } from './numeric.ts';
import { date, datetime, time } from './temporal.ts';
import { longText, text } from './text.ts';
import { multiSelect, singleSelect } from './choice.ts';
import { boolean, createdAt, email, notYetSupported, phone, reference, updatedAt, url } from './misc.ts';
import type { FieldSpec, FieldType, FieldTypeModule } from './types.ts';
import { defineType, invalid } from './base.ts';
import { FIELD_TYPES } from './types.ts';

const jsonText = { sqlType: 'TEXT' as const, check: (c: string) => `json_valid(${c})` };

const modules: Record<FieldType, FieldTypeModule> = {
  text,
  long_text: longText,
  integer,
  decimal,
  currency,
  percent,
  date,
  time,
  datetime,
  boolean,
  single_select: singleSelect,
  multi_select: multiSelect,
  email,
  phone,
  url,
  created_at: createdAt,
  updated_at: updatedAt,
  address: notYetSupported('address', jsonText, '0.4'),
  geo: notYetSupported('geo', jsonText, '0.4'),
  file: notYetSupported('file', jsonText, '0.2'),
  image: notYetSupported('image', jsonText, '0.2'),
  // n:1 und 1:1: Fremdschlüsselspalte; n:m nutzt eine Verknüpfungstabelle (wird vom DDL-Generator entschieden).
  reference,
  formula: undefined as unknown as FieldTypeModule, // unten gesetzt (delegiert an den Ergebnistyp)
  rollup: notYetSupported('rollup', null, '0.5'),
  autonumber: notYetSupported('autonumber', { sqlType: 'INTEGER' }, 'später'),
};

/** Spezifikation des Ergebnistyps einer Formel (Anzeige, Export, Vergleich). */
export function formulaResultSpec(spec: FieldSpec): FieldSpec {
  const o = spec.options ?? {};
  const type = (typeof o.resultType === 'string' ? o.resultType : 'text') as FieldType;
  const options: FieldSpec['options'] = {};
  if (type === 'currency') {
    options.currency = typeof o.currency === 'string' ? o.currency : 'EUR';
    options.scale = typeof o.scale === 'number' ? o.scale : 2;
  } else if (type === 'decimal' || type === 'percent') options.scale = typeof o.scale === 'number' ? o.scale : 2;
  return { type, options };
}

/**
 * Formel (Stufe B, Version 0.5): keine Spalte, wird beim Lesen berechnet (@forge/formula).
 * Kanonischer Wert = kanonischer Wert des Ergebnistyps.
 */
modules.formula = defineType({
  type: 'formula',
  supported: true,
  system: true,
  sqlColumn: () => null,
  parse: () => invalid('readonly', 'Formelfelder werden berechnet'),
  toSql: () => null,
  fromSql: () => ok(null),
  toJson: (v, s) => fieldType(formulaResultSpec(s).type).toJson(v, formulaResultSpec(s)),
  fromJson: (v, s) => fieldType(formulaResultSpec(s).type).fromJson(v, formulaResultSpec(s)),
  format: (v, s, ctx) => fieldType(formulaResultSpec(s).type).format(v, formulaResultSpec(s), ctx),
  compare: (a, b, s) => fieldType(formulaResultSpec(s).type).compare(a, b, formulaResultSpec(s)),
  operators: ['is_empty', 'is_not_empty'],
});

export function fieldType(type: FieldType): FieldTypeModule {
  const m = modules[type];
  if (!m) throw new Error(`Unbekannter Feldtyp: ${String(type)}`);
  return m;
}

export function isFieldType(t: unknown): t is FieldType {
  return typeof t === 'string' && (FIELD_TYPES as readonly string[]).includes(t);
}

export const MVP_FIELD_TYPES: readonly FieldType[] = FIELD_TYPES.filter((t) => modules[t].supported);
