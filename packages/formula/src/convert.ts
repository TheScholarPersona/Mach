/** Brücke zwischen kanonischen Feldwerten (@forge/field-types) und Formelwerten. */
import { err, forgeError, ok, rescale, type Result } from '@forge/foundation';
import { formulaResultSpec, type CanonicalValue, type FieldSpec } from '@forge/field-types';
import type { FieldOptions } from '@forge/definition';
import { toText, type FVal } from './values.ts';

const scaleOf = (spec: FieldSpec) => (typeof spec.options?.scale === 'number' ? spec.options.scale : spec.type === 'currency' ? 2 : spec.type === 'percent' ? 4 : 0);

export function fromFieldValue(v: CanonicalValue | null, spec: FieldSpec): FVal {
  if (v === null) return null;
  switch (spec.type) {
    case 'integer':
      return { k: 'num', u: BigInt(v as number), s: 0 };
    case 'decimal':
    case 'currency':
    case 'percent':
      return { k: 'num', u: v as bigint, s: scaleOf(spec) };
    case 'boolean':
      return { k: 'bool', v: v as boolean };
    case 'date':
      return { k: 'date', v: v as string };
    case 'datetime':
    case 'created_at':
    case 'updated_at':
      return { k: 'date', v: String(v).slice(0, 10) };
    case 'single_select': {
      const c = spec.options?.choices?.find((x) => x.id === v);
      return { k: 'text', v: c?.label ?? String(v) };
    }
    case 'multi_select':
      return { k: 'list', items: (v as string[]).map((id) => ({ k: 'text', v: spec.options?.choices?.find((x) => x.id === id)?.label ?? id }) as FVal) };
    default:
      return { k: 'text', v: String(v) };
  }
}

export type ResultType = NonNullable<FieldOptions['resultType']>;

/** Spezifikation, mit der ein Formelergebnis formatiert und gespeichert wird. */
export function resultSpec(options: FieldOptions | undefined): FieldSpec {
  return formulaResultSpec({ type: 'formula', options: options as FieldSpec['options'] });
}

export function toFieldValue(v: FVal, spec: FieldSpec): Result<CanonicalValue | null> {
  if (v === null) return ok(null);
  const bad = (msg: string) => err(forgeError('#TYP!', msg));
  switch (spec.type) {
    case 'integer':
    case 'decimal':
    case 'currency':
    case 'percent': {
      if (v.k !== 'num') return bad('Ergebnis ist keine Zahl');
      const target = spec.type === 'integer' ? 0 : scaleOf(spec);
      const r = rescale(v.u, v.s, target, 'half_up');
      if (!r.ok) return bad(r.error.message);
      if (spec.type === 'integer') {
        if (r.value > BigInt(Number.MAX_SAFE_INTEGER) || r.value < BigInt(Number.MIN_SAFE_INTEGER)) return bad('Zahl zu groß');
        return ok(Number(r.value));
      }
      return ok(r.value);
    }
    case 'boolean':
      return v.k === 'bool' ? ok(v.v) : bad('Ergebnis ist kein Ja/Nein');
    case 'date':
    case 'datetime':
      return v.k === 'date' ? ok(spec.type === 'date' ? v.v : `${v.v}T00:00:00.000Z`) : bad('Ergebnis ist kein Datum');
    default:
      return ok(toText(v));
  }
}
