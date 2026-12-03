import { ok } from '@forge/foundation';
import { TEXT_OPS, binaryCompare, defineType, invalid, isBlank, nullable, textRules } from './base.ts';

/** Harte Obergrenzen gegen Missbrauch, unabhängig von `validation.maxLength`. */
export const TEXT_HARD_LIMIT = 10_000;
export const LONG_TEXT_HARD_LIMIT = 1_000_000;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

export const text = defineType({
  type: 'text',
  sqlColumn: () => ({ sqlType: 'TEXT' }),
  parse(input) {
    if (isBlank(input)) return ok(null);
    if (typeof input !== 'string' && typeof input !== 'number') return invalid('type', 'Text erwartet');
    const s = String(input).normalize('NFC').replace(CONTROL, '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
    if (s.length > TEXT_HARD_LIMIT) return invalid('too_long', `Text länger als ${TEXT_HARD_LIMIT} Zeichen`);
    return ok(s || null);
  },
  validate: (v, spec) => textRules(v as string, spec),
  toSql: (v) => (v === null ? null : (v as string)),
  fromSql: (v) => nullable(v, (x) => (typeof x === 'string' ? ok(x) : invalid('sql', 'Text erwartet'))),
  format: (v) => (v === null ? '' : (v as string)),
  compare: (a, b) => binaryCompare(a as string, b as string),
  operators: TEXT_OPS,
});

export const longText = defineType({
  type: 'long_text',
  sqlColumn: () => ({ sqlType: 'TEXT' }),
  validateOptions: (spec) =>
    spec.options?.format !== undefined && !['plain', 'markdown'].includes(spec.options.format)
      ? [{ code: 'options.format', message: 'Format muss plain oder markdown sein' }]
      : [],
  parse(input) {
    if (isBlank(input)) return ok(null);
    if (typeof input !== 'string') return invalid('type', 'Text erwartet');
    const s = input.normalize('NFC').replace(/\r\n?/g, '\n').replace(CONTROL, '').replace(/^\s*\n|\s+$/g, '');
    if (s.length > LONG_TEXT_HARD_LIMIT) return invalid('too_long', `Text länger als ${LONG_TEXT_HARD_LIMIT} Zeichen`);
    return ok(s || null);
  },
  validate: (v, spec) => textRules(v as string, spec),
  toSql: (v) => (v === null ? null : (v as string)),
  fromSql: (v) => nullable(v, (x) => (typeof x === 'string' ? ok(x) : invalid('sql', 'Text erwartet'))),
  format: (v) => (v === null ? '' : (v as string)),
  compare: (a, b) => binaryCompare(a as string, b as string),
  operators: TEXT_OPS,
});
