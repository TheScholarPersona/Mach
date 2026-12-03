/**
 * Einstieg für alle Quellen (Studio, Import, Vorlage, KI): JSON lesen → Format hochstufen → Stufe 1 → Stufe 2.
 * Stufe 3 (Übergang zur aktiven Revision) ist Aufgabe des Migrationsplaners in @forge/data-engine.
 */
import { canonicalHash, canonicalJson } from '@forge/foundation';
import type { DefinitionIssue, ValidationReport } from './issues.ts';
import { report } from './issues.ts';
import { validateSemantics } from './semantics.ts';
import { validateStructure } from './structure.ts';
import type { AppDefinition } from './types.ts';
import { upgradeDefinition } from './upgrade.ts';

/** Größenlimit für Definitionen (Sicherheitskonzept T4). */
export const MAX_DEFINITION_BYTES = 5 * 1024 * 1024;

export interface LoadResult extends ValidationReport {
  /** Nur gesetzt, wenn die Definition gültig ist (keine Fehler, Warnungen erlaubt). */
  definition?: AppDefinition;
  fromVersion?: number;
  /** SHA-256 der kanonischen Form (nur bei gültiger Definition). */
  hash?: string;
}

export function validateDefinition(input: unknown): ValidationReport {
  const structural = validateStructure(input);
  if (structural.length) return report(structural);
  return report(validateSemantics(input as AppDefinition));
}

export function loadDefinition(input: unknown): LoadResult {
  let raw = input;
  if (typeof input === 'string') {
    if (new TextEncoder().encode(input).length > MAX_DEFINITION_BYTES) return fail('definition.too_large', `Definition größer als ${MAX_DEFINITION_BYTES / 1024 / 1024} MB`);
    try {
      raw = JSON.parse(input);
    } catch (e) {
      return fail('definition.json', `Kein gültiges JSON: ${(e as Error).message}`);
    }
  }
  const up = upgradeDefinition(raw);
  if (!up.ok) return fail(up.error.code, up.error.message);
  const r = validateDefinition(up.value.definition);
  if (!r.valid) return { ...r, fromVersion: up.value.fromVersion };
  const definition = up.value.definition as unknown as AppDefinition;
  return { ...r, definition, fromVersion: up.value.fromVersion, hash: definitionHash(definition) };
}

/** Kanonische Serialisierung ohne `$schema` (Verweis auf die Schemadatei ist kein Inhalt). */
export function canonicalDefinition(def: AppDefinition): string {
  const { $schema: _ignored, ...rest } = def;
  return canonicalJson(rest);
}

export function definitionHash(def: AppDefinition): string {
  const { $schema: _ignored, ...rest } = def;
  return canonicalHash(rest);
}

function fail(code: string, message: string): LoadResult {
  const issue: DefinitionIssue = { code, severity: 'error', path: '/', message };
  return { valid: false, issues: [issue] };
}
