/**
 * Verträge der Feldtyp-Registry (docs/architecture/05-module-und-schnittstellen.md §4).
 * Bewusst unabhängig von @forge/definition: `FieldSpec` ist die strukturelle Teilmenge einer Felddefinition.
 */
import type { Result } from '@forge/foundation';

export const FIELD_TYPES = [
  'text', 'long_text', 'integer', 'decimal', 'currency', 'percent',
  'date', 'time', 'datetime', 'boolean', 'single_select', 'multi_select',
  'email', 'phone', 'url', 'address', 'geo', 'file', 'image',
  'reference', 'formula', 'rollup', 'autonumber', 'created_at', 'updated_at',
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const FILTER_OPERATORS = [
  'eq', 'neq', 'lt', 'lte', 'gt', 'gte', 'in', 'nin', 'contains', 'starts_with', 'is_empty', 'is_not_empty', 'has_any', 'has_all',
] as const;
export type FilterOperator = (typeof FILTER_OPERATORS)[number];

export interface Choice {
  id: string;
  label: string;
  color?: string;
  archived?: boolean;
}

export interface FieldValidation {
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  message?: string;
}

export interface FieldSpec {
  type: FieldType;
  options?: Record<string, unknown> & { scale?: number; currency?: string; choices?: Choice[]; format?: string; display?: string };
  validation?: FieldValidation;
}

/**
 * Kanonische Werte im Kern:
 * text/long_text/email/phone/url/date/time/datetime/single_select → string · integer → number (sicher, ±2^53)
 * decimal/currency/percent → bigint (skaliert) · boolean → boolean · multi_select → string[] (sortiert, eindeutig)
 */
export type CanonicalValue = string | number | bigint | boolean | readonly string[];
export type SqlCell = string | number | bigint | null;
export type JsonCell = string | number | boolean | string[] | null;

export interface FormatContext {
  locale: string;
  /** IANA-Zeitzone für die Anzeige von `datetime` (Standard: Zone der Laufzeitumgebung). */
  timeZone?: string;
}

export interface ParseContext {
  locale: string;
  /** Archivierte Auswahloptionen akzeptieren (Import, Bestandsdaten). Standard: nein. */
  allowArchivedChoices?: boolean;
}

export interface ValueIssue {
  code: string;
  message: string;
}

export interface FieldTypeModule {
  readonly type: FieldType;
  /** Im MVP (0.1) vollständig unterstützt. */
  readonly supported: boolean;
  /** Wert wird vom System gesetzt (nicht schreibbar). */
  readonly system: boolean;
  /** Spaltendefinition; `null` = keine eigene Spalte (berechnet oder Systemspalte). */
  sqlColumn(spec: FieldSpec): { sqlType: 'TEXT' | 'INTEGER'; check?: (column: string) => string } | null;
  /** Semantische Prüfung der Optionen (über das JSON-Schema hinaus). */
  validateOptions(spec: FieldSpec): ValueIssue[];
  /** Nachsichtige Eingabe (UI, CSV-Import) → kanonischer Wert. Leere Eingabe → null. */
  parse(input: unknown, spec: FieldSpec, ctx: ParseContext): Result<CanonicalValue | null>;
  /** Regeln aus `validation` (min/max, Länge, Muster) für einen kanonischen Wert. */
  validate(value: CanonicalValue, spec: FieldSpec): ValueIssue[];
  toSql(value: CanonicalValue | null, spec: FieldSpec): SqlCell;
  fromSql(value: unknown, spec: FieldSpec): Result<CanonicalValue | null>;
  /** Offenes Exportformat (JSON/NDJSON): Dezimalwerte als Text, damit nichts verloren geht. */
  toJson(value: CanonicalValue | null, spec: FieldSpec): JsonCell;
  /** Strikte Rückrichtung von `toJson`. */
  fromJson(value: unknown, spec: FieldSpec): Result<CanonicalValue | null>;
  format(value: CanonicalValue | null, spec: FieldSpec, ctx: FormatContext): string;
  /** Totale Ordnung, konsistent mit der Sortierung in SQLite (binärer Textvergleich, numerisch für Zahlen). */
  compare(a: CanonicalValue, b: CanonicalValue, spec: FieldSpec): number;
  readonly operators: readonly FilterOperator[];
}
