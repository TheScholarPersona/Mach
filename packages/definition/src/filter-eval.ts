/**
 * Auswertung des Filter-AST in TypeScript (bedingte Sichtbarkeit in Formularen, Automationsbedingungen).
 * Die Semantik ist NORMATIV identisch mit dem SQL-Compiler in @forge/data-engine; ein Property-Test vergleicht beide.
 *
 * - Leere Werte (null): eq/lt/…/in/contains/has_* → falsch; neq und nin → WAHR (schließen Leere ein).
 * - contains/starts_with: Groß-/Kleinschreibung nur für ASCII ignoriert (wie SQLite LIKE).
 */
import { fieldType, type CanonicalValue, type FieldSpec } from '@forge/field-types';
import type { Filter } from './types.ts';
import { isRelativeDate, resolveRelativeDate } from './relative-dates.ts';

export interface FilterContext {
  valueOf(fieldId: string): CanonicalValue | null;
  specOf(fieldId: string): FieldSpec | undefined;
  /** Heute (JJJJ-MM-TT) für relative Datumswerte (ADR-0034); ohne Angabe sind sie ungültig. */
  today?: string;
}

const asciiLower = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

export function evaluateFilter(filter: Filter, ctx: FilterContext): boolean {
  switch (filter.op) {
    case 'and':
      return (filter as { args: Filter[] }).args.every((f) => evaluateFilter(f, ctx));
    case 'or':
      return (filter as { args: Filter[] }).args.some((f) => evaluateFilter(f, ctx));
    case 'not':
      return !evaluateFilter((filter as { arg: Filter }).arg, ctx);
  }
  const leaf = filter as { op: string; field: string; value?: unknown };
  const spec = ctx.specOf(leaf.field);
  if (!spec) throw new Error(`Filter: unbekanntes Feld ${leaf.field}`);
  const m = fieldType(spec.type);
  const v = ctx.valueOf(leaf.field);
  const parse = (x: unknown): CanonicalValue => {
    const r = m.fromJson(isRelativeDate(x) && ctx.today ? resolveRelativeDate(x, ctx.today) : x, spec);
    if (!r.ok || r.value === null) throw new Error(`Filter: ungültiger Wert für ${leaf.field}`);
    return r.value;
  };
  const eq = (a: CanonicalValue, b: CanonicalValue) => m.compare(a, b, spec) === 0;
  switch (leaf.op) {
    case 'is_empty':
      return v === null;
    case 'is_not_empty':
      return v !== null;
    case 'eq':
      return v !== null && eq(v, parse(leaf.value));
    case 'neq':
      return v === null || !eq(v, parse(leaf.value));
    case 'lt':
      return v !== null && m.compare(v, parse(leaf.value), spec) < 0;
    case 'lte':
      return v !== null && m.compare(v, parse(leaf.value), spec) <= 0;
    case 'gt':
      return v !== null && m.compare(v, parse(leaf.value), spec) > 0;
    case 'gte':
      return v !== null && m.compare(v, parse(leaf.value), spec) >= 0;
    case 'in':
      return v !== null && (leaf.value as unknown[]).some((x) => eq(v, parse(x)));
    case 'nin':
      return v === null || !(leaf.value as unknown[]).some((x) => eq(v, parse(x)));
    case 'contains':
      return v !== null && asciiLower(String(v)).includes(asciiLower(String(leaf.value)));
    case 'starts_with':
      return v !== null && asciiLower(String(v)).startsWith(asciiLower(String(leaf.value)));
    case 'has_any':
      return v !== null && (leaf.value as string[]).some((x) => (v as readonly string[]).includes(x));
    case 'has_all':
      return v !== null && (leaf.value as string[]).every((x) => (v as readonly string[]).includes(x));
    default:
      throw new Error(`Filter: unbekannter Operator ${leaf.op}`);
  }
}
