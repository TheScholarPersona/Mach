import { err, forgeError, ok, type Result } from '@forge/foundation';
import type { CanonicalValue, FieldSpec, FieldTypeModule, FilterOperator, JsonCell, SqlCell, ValueIssue } from './types.ts';

export const TEXT_OPS: readonly FilterOperator[] = ['eq', 'neq', 'in', 'nin', 'contains', 'starts_with', 'is_empty', 'is_not_empty'];
export const ORDERED_OPS: readonly FilterOperator[] = ['eq', 'neq', 'lt', 'lte', 'gt', 'gte', 'in', 'nin', 'is_empty', 'is_not_empty'];
export const BOOL_OPS: readonly FilterOperator[] = ['eq', 'neq', 'is_empty', 'is_not_empty'];
export const SELECT_OPS: readonly FilterOperator[] = ['eq', 'neq', 'in', 'nin', 'is_empty', 'is_not_empty'];
export const MULTI_OPS: readonly FilterOperator[] = ['has_any', 'has_all', 'is_empty', 'is_not_empty'];

export const invalid = (code: string, message: string): Result<never> => err(forgeError(`value.${code}`, message));
export const issue = (code: string, message: string): ValueIssue => ({ code: `value.${code}`, message });

export const isBlank = (v: unknown): boolean => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

/**
 * Vergleich nach Unicode-Codepunkten. Entspricht exakt der BINARY-Kollation von SQLite (UTF-8-Bytes),
 * anders als `a < b` in JavaScript (UTF-16-Einheiten; weicht bei Zeichen außerhalb der BMP ab).
 */
export function binaryCompare(a: string, b: string): number {
  if (a === b) return 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a.charCodeAt(i);
    const y = b.charCodeAt(i);
    if (x === y) continue;
    const xs = x >= 0xd800 && x <= 0xdfff;
    const ys = y >= 0xd800 && y <= 0xdfff;
    // Surrogate (Zeichen ≥ U+10000) sind in Codepunkt-Reihenfolge größer als jedes BMP-Zeichen.
    if (xs !== ys) return xs ? 1 : -1;
    return x < y ? -1 : 1;
  }
  return a.length - b.length < 0 ? -1 : a.length === b.length ? 0 : 1;
}

/** Prüft Länge und Muster eines Textwerts gemäß `validation`. */
export function textRules(value: string, spec: FieldSpec): ValueIssue[] {
  const v = spec.validation;
  if (!v) return [];
  const out: ValueIssue[] = [];
  const len = [...value].length;
  if (v.minLength !== undefined && len < v.minLength) out.push(issue('min_length', v.message ?? `Mindestens ${v.minLength} Zeichen`));
  if (v.maxLength !== undefined && len > v.maxLength) out.push(issue('max_length', v.message ?? `Höchstens ${v.maxLength} Zeichen`));
  if (v.pattern !== undefined) {
    let re: RegExp;
    try {
      re = new RegExp(v.pattern, 'u');
    } catch {
      return [...out, issue('pattern_invalid', 'Ungültiges Prüfmuster in der Felddefinition')];
    }
    if (!re.test(value)) out.push(issue('pattern', v.message ?? 'Format ungültig'));
  }
  return out;
}

type Partial2 = Omit<FieldTypeModule, 'toJson' | 'fromJson' | 'validateOptions' | 'validate' | 'supported' | 'system'> &
  Partial<Pick<FieldTypeModule, 'toJson' | 'fromJson' | 'validateOptions' | 'validate' | 'supported' | 'system'>>;

/** Standardimplementierungen für JSON (= SQL-Darstellung) und leere Regeln. */
export function defineType(m: Partial2): FieldTypeModule {
  const mod: FieldTypeModule = {
    supported: true,
    system: false,
    validateOptions: () => [],
    validate: () => [],
    toJson: (value, spec) => mod.toSql(value, spec) as JsonCell,
    fromJson: (value, spec) => mod.fromSql(value, spec),
    ...m,
  };
  return mod;
}

export const nullable = <T extends CanonicalValue>(v: unknown, f: (x: unknown) => Result<T>): Result<T | null> => (v === null || v === undefined ? ok(null) : f(v));

export const sqlOrNull = (v: CanonicalValue | null, f: (x: CanonicalValue) => SqlCell): SqlCell => (v === null ? null : f(v));
