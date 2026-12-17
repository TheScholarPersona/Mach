/**
 * Rollup-Felder (ADR-0087): Wert über eine Verknüpfung zusammenfassen – Anzahl, Summe, Minimum, Maximum, Ja/Nein-Auswertungen.
 * Reine Logik über die Definition; die SQL-Übersetzung liegt in @forge/data-engine.
 */
import type { AppDefinition, FieldDef, FieldOptions, RelationDef, TableDef } from './types.ts';

export const ROLLUP_AGGREGATES = ['count', 'count_values', 'sum', 'min', 'max', 'count_true', 'all_true', 'any_true'] as const;
export type RollupAggregate = (typeof ROLLUP_AGGREGATES)[number];

/** Zahlenarten, die exakt als Ganzzahl gespeichert sind (Summe ohne Gleitkomma). */
export const ROLLUP_SUM_TYPES: ReadonlySet<string> = new Set(['integer', 'decimal', 'currency', 'percent']);
/** Geordnete Arten für Minimum und Maximum. */
export const ROLLUP_MINMAX_TYPES: ReadonlySet<string> = new Set(['integer', 'decimal', 'currency', 'percent', 'date', 'datetime', 'time']);
/** Gespeicherte Feldarten, deren Vorhandensein gezählt werden kann. */
const ROLLUP_COUNTABLE: ReadonlySet<string> = new Set(['text', 'long_text', 'integer', 'decimal', 'currency', 'percent', 'date', 'time', 'datetime', 'boolean', 'single_select', 'email', 'phone', 'url']);

/** Wie die verknüpften Einträge erreicht werden. */
export type RollupPath =
  /** n:1 rückwärts: Einträge der anderen Tabelle, deren Verknüpfungsfeld auf diesen Eintrag zeigt. */
  | { kind: 'children'; relation: RelationDef; tableId: string; fkFieldId: string }
  /** n:m: über die Verknüpfungstabelle, von der Ausgangs- (left) oder Zielseite (right). */
  | { kind: 'links'; relation: RelationDef; tableId: string; side: 'left' | 'right' };

export interface RollupOptions extends FieldOptions {
  relationId: string;
  aggregate: RollupAggregate;
  fieldId?: string;
}

export interface RollupProblem {
  code: 'rollup.relation' | 'rollup.field' | 'rollup.aggregate' | 'rollup.result';
  message: string;
}

/** Verknüpfungen, über die eine Tabelle zusammenfassen kann (n:1 rückwärts, n:m beidseitig), nur innerhalb der App. */
export function rollupPaths(def: AppDefinition, tableId: string): RollupPath[] {
  const out: RollupPath[] = [];
  for (const r of def.relations ?? []) {
    if (r.to.appId && r.to.appId !== def.app.id) continue;
    if (r.kind === 'many_to_many') {
      if (r.from.tableId === tableId) out.push({ kind: 'links', relation: r, tableId: r.to.tableId, side: 'left' });
      if (r.to.tableId === tableId) out.push({ kind: 'links', relation: r, tableId: r.from.tableId, side: 'right' });
    } else if (r.to.tableId === tableId) out.push({ kind: 'children', relation: r, tableId: r.from.tableId, fkFieldId: r.from.fieldId });
  }
  return out;
}

export function rollupPath(def: AppDefinition, tableId: string, relationId: string): RollupPath | undefined {
  return rollupPaths(def, tableId).find((p) => p.relation.id === relationId);
}

/** Ergebnisart eines Rollups; undefined, wenn Zusammenfassung und Feld nicht zusammenpassen. */
export function rollupResultOptions(aggregate: RollupAggregate, target: FieldDef | undefined): Pick<FieldOptions, 'resultType' | 'scale' | 'currency'> | undefined {
  switch (aggregate) {
    case 'count':
      return { resultType: 'integer' };
    case 'count_values':
      return target && ROLLUP_COUNTABLE.has(target.type) ? { resultType: 'integer' } : undefined;
    case 'count_true':
      return target?.type === 'boolean' ? { resultType: 'integer' } : undefined;
    case 'all_true':
    case 'any_true':
      return target?.type === 'boolean' ? { resultType: 'boolean' } : undefined;
    case 'sum':
    case 'min':
    case 'max': {
      if (!target || !(aggregate === 'sum' ? ROLLUP_SUM_TYPES : ROLLUP_MINMAX_TYPES).has(target.type)) return undefined;
      if (target.type === 'time') return undefined; // Uhrzeit ist kein Ergebnistyp von berechneten Feldern
      const o: Pick<FieldOptions, 'resultType' | 'scale' | 'currency'> = { resultType: target.type as FieldOptions['resultType'] };
      if (target.type === 'currency') {
        o.currency = typeof target.options?.currency === 'string' ? target.options.currency : 'EUR';
        o.scale = typeof target.options?.scale === 'number' ? target.options.scale : 2;
      } else if (target.type === 'decimal' || target.type === 'percent') o.scale = typeof target.options?.scale === 'number' ? target.options.scale : 2;
      return o;
    }
  }
}

/** Vollständige Optionen für ein neues Rollup-Feld (Studio); undefined, wenn die Kombination nicht passt. */
export function buildRollupOptions(def: AppDefinition, tableId: string, relationId: string, aggregate: RollupAggregate, fieldId?: string): RollupOptions | undefined {
  const path = rollupPath(def, tableId, relationId);
  if (!path) return undefined;
  const target = fieldId ? def.tables.find((t) => t.id === path.tableId)?.fields.find((f) => f.id === fieldId && !f.archived) : undefined;
  if (fieldId && !target) return undefined;
  const result = rollupResultOptions(aggregate, target);
  if (!result) return undefined;
  return { relationId, aggregate, ...(fieldId && aggregate !== 'count' ? { fieldId } : {}), ...result };
}

/** Prüft ein Rollup-Feld gegen die Definition. */
export function rollupProblems(def: AppDefinition, t: TableDef, f: FieldDef): RollupProblem[] {
  const o = (f.options ?? {}) as Partial<RollupOptions>;
  const path = typeof o.relationId === 'string' ? rollupPath(def, t.id, o.relationId) : undefined;
  if (!path) return [{ code: 'rollup.relation', message: `„${f.label}“: Die Verknüpfung führt nicht zu mehreren Einträgen dieser Tabelle (n:1 rückwärts oder n:m innerhalb der App)` }];
  if (!(ROLLUP_AGGREGATES as readonly string[]).includes(String(o.aggregate))) return [{ code: 'rollup.aggregate', message: `„${f.label}“: Unbekannte Zusammenfassung` }];
  const aggregate = o.aggregate as RollupAggregate;
  let target: FieldDef | undefined;
  if (aggregate !== 'count') {
    target = def.tables.find((x) => x.id === path.tableId)?.fields.find((x) => x.id === o.fieldId);
    if (!target) return [{ code: 'rollup.field', message: `„${f.label}“: Das zusammengefasste Feld fehlt in der verknüpften Tabelle` }];
  }
  const want = rollupResultOptions(aggregate, target);
  if (!want) return [{ code: 'rollup.aggregate', message: `„${f.label}“: ${AGG_LABEL[aggregate]} passt nicht zu „${target?.label ?? ''}“` }];
  const mismatch = (['resultType', 'scale', 'currency'] as const).some((k) => (want[k] ?? undefined) !== (o[k] ?? undefined));
  return mismatch ? [{ code: 'rollup.result', message: `„${f.label}“: Ergebnistyp passt nicht zum zusammengefassten Feld` }] : [];
}

export const AGG_LABEL: Record<RollupAggregate, string> = {
  count: 'Anzahl',
  count_values: 'Anzahl ausgefüllt',
  sum: 'Summe',
  min: 'Minimum',
  max: 'Maximum',
  count_true: 'Anzahl „Ja“',
  all_true: 'Alle „Ja“',
  any_true: 'Mindestens ein „Ja“',
};
