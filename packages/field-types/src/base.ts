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

export const binaryCompare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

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
