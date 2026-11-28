import { currency, decimal, integer, percent } from './numeric.ts';
import { date, datetime, time } from './temporal.ts';
import { longText, text } from './text.ts';
import { multiSelect, singleSelect } from './choice.ts';
import { boolean, createdAt, email, notYetSupported, phone, updatedAt, url } from './misc.ts';
import type { FieldType, FieldTypeModule } from './types.ts';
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
  reference: notYetSupported('reference', { sqlType: 'TEXT' }, '0.3'),
  formula: notYetSupported('formula', null, '0.5'),
  rollup: notYetSupported('rollup', null, '0.5'),
  autonumber: notYetSupported('autonumber', { sqlType: 'INTEGER' }, 'später'),
};

export function fieldType(type: FieldType): FieldTypeModule {
  const m = modules[type];
  if (!m) throw new Error(`Unbekannter Feldtyp: ${String(type)}`);
  return m;
}

export function isFieldType(t: unknown): t is FieldType {
  return typeof t === 'string' && (FIELD_TYPES as readonly string[]).includes(t);
}

export const MVP_FIELD_TYPES: readonly FieldType[] = FIELD_TYPES.filter((t) => modules[t].supported);
