/**
 * Formelfelder im Studio (Stufe B). Quelltext wird geparst und als AST mit Feld-IDs gespeichert;
 * angezeigt wird immer der aus dem AST erzeugte Text (Umbenennen von Feldern bricht keine Formel).
 */
import { err, forgeError, keyFromLabel, newId, ok, type RandomSource, type Result } from '@forge/foundation';
import type { AppDefinition, FieldDef, FieldOptions, FormulaNode } from '@forge/definition';
import { checkFormula, FUNCTIONS, parseFormula, printFormula, type FormulaIssue } from '@forge/formula';

export type FormulaResultType = NonNullable<FieldOptions['resultType']>;

export interface FormulaInput {
  source: string;
  resultType: FormulaResultType;
  /** Nachkommastellen für decimal/currency/percent (Standard 2). */
  scale?: number;
  currency?: string;
}

const fail = (code: string, message: string, details?: Record<string, unknown>): Result<never> => err(forgeError(`studio.${code}`, message, details ? { details } : {}));

export const FORMULA_RESULT_TYPES: { type: FormulaResultType; label: string }[] = [
  { type: 'text', label: 'Text' },
  { type: 'decimal', label: 'Dezimalzahl' },
  { type: 'integer', label: 'Ganzzahl' },
  { type: 'currency', label: 'Währung' },
  { type: 'percent', label: 'Prozent' },
  { type: 'date', label: 'Datum' },
  { type: 'boolean', label: 'Ja / Nein' },
];

/** Funktionsliste für die Hilfe im Formeleditor. */
export const FORMULA_FUNCTIONS: { name: string; help: string }[] = Object.entries(FUNCTIONS).map(([name, f]) => ({ name, help: f.help }));

function buildOptions(input: FormulaInput, ast: FormulaNode, source: string): FieldOptions {
  const o: FieldOptions = { resultType: input.resultType, expression: { languageVersion: 1, source, ast } };
  if (input.resultType === 'currency') {
    o.currency = input.currency ?? 'EUR';
    o.scale = input.scale ?? 2;
  } else if (input.resultType === 'decimal' || input.resultType === 'percent') o.scale = input.scale ?? 2;
  return o;
}

export interface FormulaCheck {
  ok: boolean;
  /** Normalisierter Text (aus dem AST gedruckt). */
  normalized?: string;
  ast?: FormulaNode;
  /** Syntax- oder Prüffehler (für die Live-Anzeige im Editor). */
  issues: FormulaIssue[];
}

/** Prüft einen Formeltext im Kontext einer Tabelle, ohne den Entwurf zu ändern (Live-Prüfung im Editor). */
export function previewFormula(def: AppDefinition, tableId: string, input: FormulaInput, selfFieldId?: string): FormulaCheck {
  const table = def.tables.find((t) => t.id === tableId);
  if (!table) return { ok: false, issues: [{ code: 'formula.table', message: 'Tabelle nicht gefunden', path: '' }] };
  const parsed = parseFormula(input.source, { def, table });
  if (!parsed.ok) return { ok: false, issues: [{ code: parsed.error.code, message: parsed.error.message, path: '' }] };
  const issues = checkFormula(parsed.value, def, table, input.resultType, '');
  if (selfFieldId && dependsOn(def, parsed.value, selfFieldId)) issues.push({ code: 'formula.cycle', message: 'Die Formel verweist (auch indirekt) auf sich selbst', path: '' });
  return { ok: issues.length === 0, normalized: printFormula(parsed.value, { def, table }), ast: parsed.value, issues };
}

/** Verwendet ein AST (direkt oder über andere Formeln der Definition) das Feld? */
function dependsOn(def: AppDefinition, ast: FormulaNode, fieldId: string, seen = new Set<string>()): boolean {
  const fields = new Map(def.tables.flatMap((t) => t.fields.map((f) => [f.id, f] as const)));
  const walk = (n: FormulaNode): boolean => {
    if ('field' in n) {
      if (n.field === fieldId) return true;
      const f = fields.get(n.field);
      if (f?.type === 'formula' && f.options?.expression && !seen.has(f.id)) {
        seen.add(f.id);
        return walk(f.options.expression.ast);
      }
      return false;
    }
    return 'args' in n ? n.args.some(walk) : false;
  };
  return walk(ast);
}

export function addFormulaField(def: AppDefinition, tableId: string, label: string, input: FormulaInput, ctx: { random?: RandomSource } = {}): Result<{ def: AppDefinition; fieldId: string }> {
  const name = label.trim();
  if (!name) return fail('name_required', 'Bitte eine Bezeichnung angeben');
  const check = previewFormula(def, tableId, input);
  if (!check.ok || !check.ast) return fail('formula_invalid', check.issues[0]?.message ?? 'Formel ungültig', { issues: check.issues });
  const d = structuredClone(def);
  const t = d.tables.find((x) => x.id === tableId)!;
  const f: FieldDef = {
    id: newId('fld', ctx.random),
    key: keyFromLabel(name, new Set(t.fields.map((x) => x.key))),
    label: name,
    type: 'formula',
    options: buildOptions(input, check.ast, check.normalized!),
    createdInRevision: d.app.revision,
  };
  t.fields.push(f);
  return ok({ def: d, fieldId: f.id });
}

/** Ändert Ausdruck und/oder Ergebnistyp. Formeln haben keine Spalte – die Änderung ist immer sicher. */
export function setFormula(def: AppDefinition, tableId: string, fieldId: string, input: FormulaInput): Result<AppDefinition> {
  const t = def.tables.find((x) => x.id === tableId);
  const f = t?.fields.find((x) => x.id === fieldId);
  if (!t || !f || f.type !== 'formula') return fail('field_missing', 'Formelfeld nicht gefunden');
  const check = previewFormula(def, tableId, input, fieldId);
  if (!check.ok || !check.ast) return fail('formula_invalid', check.issues[0]?.message ?? 'Formel ungültig', { issues: check.issues });
  const d = structuredClone(def);
  const g = d.tables.find((x) => x.id === tableId)!.fields.find((x) => x.id === fieldId)!;
  g.options = { ...(g.options?.format ? { format: g.options.format } : {}), ...buildOptions(input, check.ast, check.normalized!) };
  return ok(d);
}

/** Aktueller Formeltext eines Feldes (mit heutigen Feldbezeichnungen). */
export function formulaSource(def: AppDefinition, tableId: string, fieldId: string): string {
  const table = def.tables.find((t) => t.id === tableId);
  const f = table?.fields.find((x) => x.id === fieldId);
  if (!table || !f?.options?.expression) return '';
  return printFormula(f.options.expression.ast, { def, table });
}

/** Formelfelder, die ein Feld verwenden (direkt oder über eine Verknüpfung). */
export function formulaUsages(def: AppDefinition, fieldId: string): FieldDef[] {
  const out: FieldDef[] = [];
  for (const t of def.tables)
    for (const f of t.fields) {
      if (f.type !== 'formula' || f.id === fieldId || !f.options?.expression) continue;
      const walk = (n: FormulaNode): boolean => ('field' in n ? n.field === fieldId || n.via !== undefined && relationUses(def, n.via, fieldId) : 'args' in n ? n.args.some(walk) : false);
      if (walk(f.options.expression.ast)) out.push(f);
    }
  return out;
}

const relationUses = (def: AppDefinition, relationId: string, fieldId: string) => {
  const r = (def.relations ?? []).find((x) => x.id === relationId);
  return !!r && (r.from.fieldId === fieldId || r.to.inverseFieldId === fieldId);
};
