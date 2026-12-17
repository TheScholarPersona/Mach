/**
 * Rollup-Felder im Studio (ADR-0087): Zusammenfassung verknüpfter Einträge (Anzahl, Summe, Minimum, Maximum, Ja/Nein).
 * Die Prüfregeln liegen in @forge/definition (rollupProblems); hier nur Auswahl und Anlegen.
 */
import { err, forgeError, keyFromLabel, newId, ok, type RandomSource, type Result } from '@forge/foundation';
import { AGG_LABEL, buildRollupOptions, rollupPaths, rollupResultOptions, ROLLUP_AGGREGATES, type AppDefinition, type FieldDef, type RollupAggregate } from '@forge/definition';

const fail = (code: string, message: string): Result<never> => err(forgeError(`studio.${code}`, message));

export interface RollupSourceChoice {
  relationId: string;
  /** Tabelle der zusammengefassten Einträge. */
  tableId: string;
  tableName: string;
  /** Verknüpfungsfeld, über das die Einträge zusammenhängen. */
  viaLabel: string;
  label: string;
}

/** Verknüpfungen, über die die Tabelle zusammenfassen kann, mit lesbarer Bezeichnung. */
export function rollupSources(def: AppDefinition, tableId: string): RollupSourceChoice[] {
  return rollupPaths(def, tableId).map((p) => {
    const other = def.tables.find((t) => t.id === p.tableId);
    const via =
      p.kind === 'children'
        ? other?.fields.find((f) => f.id === p.fkFieldId)
        : p.side === 'left'
          ? def.tables.find((t) => t.id === tableId)?.fields.find((f) => f.id === p.relation.from.fieldId)
          : other?.fields.find((f) => f.id === p.relation.from.fieldId);
    const tableName = other?.name ?? p.tableId;
    const viaLabel = via?.label ?? p.relation.id;
    return { relationId: p.relation.id, tableId: p.tableId, tableName, viaLabel, label: `${tableName} (über „${viaLabel}“)` };
  });
}

/** Zusammenfassungen, die zu einem Feld der verknüpften Tabelle passen (ohne Feld: nur Anzahl). */
export function rollupAggregatesFor(target: FieldDef | undefined): { aggregate: RollupAggregate; label: string }[] {
  return ROLLUP_AGGREGATES.filter((a) => (a === 'count' ? !target : !!target && !!rollupResultOptions(a, target))).map((a) => ({ aggregate: a, label: AGG_LABEL[a] }));
}

/** Felder der verknüpften Tabelle, die sich zusammenfassen lassen. */
export function rollupTargetFields(def: AppDefinition, tableId: string, relationId: string): FieldDef[] {
  const p = rollupPaths(def, tableId).find((x) => x.relation.id === relationId);
  const t = p && def.tables.find((x) => x.id === p.tableId);
  return t ? t.fields.filter((f) => !f.archived && rollupAggregatesFor(f).length > 0) : [];
}

export interface RollupInput {
  relationId: string;
  aggregate: RollupAggregate;
  fieldId?: string;
}

export function addRollupField(def: AppDefinition, tableId: string, label: string, input: RollupInput, ctx: { random?: RandomSource } = {}): Result<{ def: AppDefinition; fieldId: string }> {
  const name = label.trim();
  if (!name) return fail('name_required', 'Bitte eine Bezeichnung angeben');
  const options = buildRollupOptions(def, tableId, input.relationId, input.aggregate, input.aggregate === 'count' ? undefined : input.fieldId);
  if (!options) return fail('rollup_invalid', 'Diese Zusammenfassung passt nicht zur gewählten Verknüpfung oder zum Feld');
  const d = structuredClone(def);
  const t = d.tables.find((x) => x.id === tableId)!;
  const f: FieldDef = { id: newId('fld', ctx.random), key: keyFromLabel(name, new Set(t.fields.map((x) => x.key))), label: name, type: 'rollup', options, createdInRevision: d.app.revision };
  t.fields.push(f);
  return ok({ def: d, fieldId: f.id });
}

/** Ändert Verknüpfung, Zusammenfassung oder Feld. Rollups haben keine Spalte – die Änderung ist immer sicher. */
export function setRollup(def: AppDefinition, tableId: string, fieldId: string, input: RollupInput): Result<AppDefinition> {
  const f = def.tables.find((x) => x.id === tableId)?.fields.find((x) => x.id === fieldId);
  if (!f || f.type !== 'rollup') return fail('field_missing', 'Zusammenfassung nicht gefunden');
  const options = buildRollupOptions(def, tableId, input.relationId, input.aggregate, input.aggregate === 'count' ? undefined : input.fieldId);
  if (!options) return fail('rollup_invalid', 'Diese Zusammenfassung passt nicht zur gewählten Verknüpfung oder zum Feld');
  const d = structuredClone(def);
  d.tables.find((x) => x.id === tableId)!.fields.find((x) => x.id === fieldId)!.options = options;
  return ok(d);
}

/** Rollup-Felder, die ein Feld oder eine Beziehung verwenden. */
export function rollupUsages(def: AppDefinition, id: string): FieldDef[] {
  return def.tables.flatMap((t) => t.fields.filter((f) => f.type === 'rollup' && !f.archived && (f.options?.fieldId === id || f.options?.relationId === id)));
}
