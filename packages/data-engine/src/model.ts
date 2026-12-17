/**
 * Laufzeitmodell einer veröffentlichten Definition: wo und wie jedes Feld gespeichert ist.
 * Einzige Stelle, die Felder auf physische Spalten abbildet (docs/architecture/03 §3–5).
 */
import { fieldType, type FieldSpec, type FieldTypeModule } from '@forge/field-types';
import type { AppDefinition, FieldDef, RelationDef, TableDef } from '@forge/definition';
import { columnName, linkTableName, tableName } from './sql.ts';
import { rollupSql } from './rollups.ts';

export type FieldStorage =
  | { kind: 'column'; column: string }
  | { kind: 'system'; column: '_created_at' | '_updated_at' }
  /** n:m – Ausgangsseite, gespeichert in einer Verknüpfungstabelle */
  | { kind: 'link'; relation: RelationDef; linkTable: string }
  /** Rückwärtsseite einer Beziehung – wird abgefragt, nicht gespeichert */
  | { kind: 'inverse'; relation: RelationDef }
  /** Rollup (ADR-0087): korrelierte SQL-Unterabfrage, beim Lesen ergänzt */
  | { kind: 'rollup'; expr: string }
  /** Formel – berechnet */
  | { kind: 'computed' };

export interface FieldModel {
  readonly field: FieldDef;
  readonly spec: FieldSpec;
  readonly module: FieldTypeModule;
  readonly storage: FieldStorage;
  /** Schreibbar über Commands (Spalte, nicht archiviert, Typ im MVP unterstützt). */
  readonly writable: boolean;
  /** Bei Verknüpfungen: die Beziehung (Ausgangs- oder Rückwärtsseite). */
  readonly relation?: RelationDef;
}

export interface TableModel {
  readonly appId: string;
  readonly table: TableDef;
  readonly sqlName: string;
  readonly fields: ReadonlyMap<string, FieldModel>;
  /** Felder in Definitionsreihenfolge. */
  readonly ordered: readonly FieldModel[];
}

export interface AppModel {
  readonly def: AppDefinition;
  readonly tables: ReadonlyMap<string, TableModel>;
  readonly relations: ReadonlyMap<string, RelationDef>;
}

export const specOf = (f: FieldDef): FieldSpec => ({ type: f.type, options: f.options as FieldSpec['options'], validation: f.validation });

export function buildAppModel(def: AppDefinition): AppModel {
  const relations = new Map((def.relations ?? []).map((r) => [r.id, r] as const));
  const ownerOf = new Map<string, RelationDef>();
  const inverseOf = new Map<string, RelationDef>();
  for (const r of relations.values()) {
    ownerOf.set(r.from.fieldId, r);
    if (r.to.inverseFieldId) inverseOf.set(r.to.inverseFieldId, r);
  }

  const tables = new Map<string, TableModel>();
  for (const t of def.tables) {
    const ordered = t.fields.map((f): FieldModel => {
      const module = fieldType(f.type);
      let storage: FieldStorage;
      if (f.type === 'created_at' || f.type === 'updated_at') storage = { kind: 'system', column: `_${f.type}` };
      else if (f.type === 'reference') {
        const own = ownerOf.get(f.id);
        const inv = inverseOf.get(f.id);
        if (own && own.kind === 'many_to_many') storage = { kind: 'link', relation: own, linkTable: linkTableName(own.id) };
        else if (own) storage = { kind: 'column', column: columnName(f.id) };
        else if (inv) storage = { kind: 'inverse', relation: inv };
        else storage = { kind: 'computed' };
      } else if (f.type === 'rollup') {
        const expr = rollupSql(def, t.id, f);
        storage = expr ? { kind: 'rollup', expr } : { kind: 'computed' };
      } else if (module.sqlColumn(specOf(f)) === null) storage = { kind: 'computed' };
      else storage = { kind: 'column', column: columnName(f.id) };
      const relation = f.type === 'reference' ? (ownerOf.get(f.id) ?? inverseOf.get(f.id)) : undefined;
      return { field: f, spec: specOf(f), module, storage, writable: (storage.kind === 'column' || storage.kind === 'link') && !f.archived && module.supported && !module.system, ...(relation ? { relation } : {}) };
    });
    tables.set(t.id, { appId: def.app.id, table: t, sqlName: tableName(t.id), fields: new Map(ordered.map((m) => [m.field.id, m] as const)), ordered });
  }
  return { def, tables, relations };
}

export function requireTable(model: AppModel, tableId: string): TableModel {
  const t = model.tables.get(tableId);
  if (!t) throw new Error(`Tabelle ${tableId} gehört nicht zur App ${model.def.app.id}`);
  return t;
}
