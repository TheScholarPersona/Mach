import { ok, type Result } from '@forge/foundation';
import { MULTI_OPS, SELECT_OPS, binaryCompare, defineType, invalid, isBlank } from './base.ts';
import type { CanonicalValue, Choice, FieldSpec, ParseContext, ValueIssue } from './types.ts';

const choicesOf = (spec: FieldSpec): Choice[] => (Array.isArray(spec.options?.choices) ? spec.options.choices : []);

function resolveChoice(token: string, spec: FieldSpec, ctx: ParseContext): Result<string> {
  const t = token.trim().normalize('NFC');
  const all = choicesOf(spec);
  const c = all.find((x) => x.id === t) ?? all.find((x) => x.label.normalize('NFC').toLocaleLowerCase(ctx.locale) === t.toLocaleLowerCase(ctx.locale));
  if (!c) return invalid('choice', `Unbekannte Auswahl: „${token}“`);
  if (c.archived && !ctx.allowArchivedChoices) return invalid('choice_archived', `Auswahl „${c.label}“ ist archiviert`);
  return ok(c.id);
}

function validateChoices(spec: FieldSpec): ValueIssue[] {
  const out: ValueIssue[] = [];
  const ids = new Set<string>();
  const labels = new Set<string>();
  for (const c of choicesOf(spec)) {
    if (ids.has(c.id)) out.push({ code: 'options.choice_duplicate_id', message: `Auswahl-ID doppelt: ${c.id}` });
    const l = c.label.trim().toLowerCase();
    if (labels.has(l) && !c.archived) out.push({ code: 'options.choice_duplicate_label', message: `Auswahl-Bezeichnung doppelt: ${c.label}` });
    ids.add(c.id);
    if (!c.archived) labels.add(l);
  }
  return out;
}

const knownId = (id: unknown, spec: FieldSpec): id is string => typeof id === 'string' && choicesOf(spec).some((c) => c.id === id);
const labelOf = (id: string, spec: FieldSpec) => choicesOf(spec).find((c) => c.id === id)?.label ?? id;
const orderOf = (id: string, spec: FieldSpec) => {
  const i = choicesOf(spec).findIndex((c) => c.id === id);
  return i < 0 ? Number.MAX_SAFE_INTEGER : i;
};

export const singleSelect = defineType({
  type: 'single_select',
  sqlColumn: () => ({ sqlType: 'TEXT' }),
  validateOptions: validateChoices,
  parse: (input, spec, ctx) => (isBlank(input) ? ok(null) : typeof input === 'string' ? resolveChoice(input, spec, ctx) : invalid('type', 'Auswahl erwartet')),
  toSql: (v) => (v === null ? null : (v as string)),
  fromSql: (v, spec) => (v === null || v === undefined ? ok(null) : knownId(v, spec) ? ok(v) : invalid('sql', `Unbekannte Auswahl-ID ${String(v)}`)),
  format: (v, spec) => (v === null ? '' : labelOf(v as string, spec)),
  // Sortierung nach Reihenfolge der Optionen ist fachlich sinnvoller als nach ID (für Abfragen über CASE-Ausdruck).
  compare: (a, b, spec) => orderOf(a as string, spec) - orderOf(b as string, spec) || binaryCompare(a as string, b as string),
  operators: SELECT_OPS,
});

const canonicalSet = (ids: Iterable<string>): string[] => [...new Set(ids)].sort(binaryCompare);

export const multiSelect = defineType({
  type: 'multi_select',
  sqlColumn: () => ({ sqlType: 'TEXT', check: (c) => `json_valid(${c}) AND json_type(${c}) = 'array'` }),
  validateOptions: validateChoices,
  parse(input, spec, ctx) {
    if (isBlank(input)) return ok(null);
    const tokens = Array.isArray(input) ? input : typeof input === 'string' ? input.split(/[;,\n]/) : null;
    if (!tokens) return invalid('type', 'Liste von Auswahlen erwartet');
    const ids: string[] = [];
    for (const t of tokens) {
      if (typeof t !== 'string') return invalid('type', 'Auswahl als Text erwartet');
      if (!t.trim()) continue;
      const r = resolveChoice(t, spec, ctx);
      if (!r.ok) return r;
      ids.push(r.value);
    }
    return ok(ids.length ? canonicalSet(ids) : null);
  },
  toSql: (v) => (v === null ? null : JSON.stringify(v)),
  fromSql(v, spec) {
    if (v === null || v === undefined) return ok(null);
    let arr: unknown;
    try {
      arr = typeof v === 'string' ? JSON.parse(v) : null;
    } catch {
      arr = null;
    }
    if (!Array.isArray(arr) || !arr.every((x) => knownId(x, spec))) return invalid('sql', 'Liste bekannter Auswahl-IDs erwartet');
    return ok(arr.length ? canonicalSet(arr as string[]) : null);
  },
  toJson: (v) => (v === null ? null : [...(v as string[])]),
  fromJson(v, spec) {
    if (v === null || v === undefined) return ok(null);
    if (!Array.isArray(v) || !v.every((x) => knownId(x, spec))) return invalid('json', 'Liste bekannter Auswahl-IDs erwartet');
    return ok(v.length ? canonicalSet(v as string[]) : null);
  },
  format: (v, spec) =>
    v === null
      ? ''
      : [...(v as string[])]
          .sort((a, b) => orderOf(a, spec) - orderOf(b, spec))
          .map((id) => labelOf(id, spec))
          .join(', '),
  compare: (a: CanonicalValue, b: CanonicalValue) => binaryCompare(JSON.stringify(a), JSON.stringify(b)),
  operators: MULTI_OPS,
});
