/**
 * Auflösung von Feldverweisen in Formeln gegen eine App-Definition.
 * `[Feld]` → Feld der eigenen Tabelle; `[Verknüpfung].[Feld]` → über eine Beziehung:
 *  - Ausgangsseite (n:1): Einzelwert des verknüpften Datensatzes („Lookup“),
 *  - Rückwärtsseite (1:n): Liste der Werte aller verknüpften Datensätze (nur in Aggregatfunktionen).
 */
import type { AppDefinition, FieldDef, RelationDef, TableDef } from '@forge/definition';

export interface FormulaSchema {
  def: AppDefinition;
  table: TableDef;
}

export type ViaDirection = 'lookup' | 'aggregate';

export interface ResolvedVia {
  relation: RelationDef;
  direction: ViaDirection;
  /** Tabelle, in der das Zielfeld liegt. */
  table: TableDef;
}

const norm = (s: string) => s.trim().normalize('NFC').toLocaleLowerCase('de-DE');

export function findField(table: TableDef, name: string): FieldDef | undefined {
  const n = norm(name);
  return table.fields.find((f) => !f.archived && norm(f.label) === n) ?? table.fields.find((f) => !f.archived && f.key === name.trim());
}

/** Beziehung hinter einem Verknüpfungsfeld der Tabelle `table` (Ausgangs- oder Rückwärtsseite). */
export function viaOf(def: AppDefinition, table: TableDef, refField: FieldDef): ResolvedVia | undefined {
  if (refField.type !== 'reference') return undefined;
  for (const r of def.relations ?? []) {
    if (r.from.tableId === table.id && r.from.fieldId === refField.id) {
      const t = def.tables.find((x) => x.id === r.to.tableId);
      return t ? { relation: r, direction: 'lookup', table: t } : undefined;
    }
    if (r.to.tableId === table.id && r.to.inverseFieldId === refField.id) {
      const t = def.tables.find((x) => x.id === r.from.tableId);
      return t ? { relation: r, direction: 'aggregate', table: t } : undefined;
    }
  }
  return undefined;
}

/** Richtung und Zieltabelle einer Beziehung aus Sicht von `table` (für Auswertung und Druck). */
export function directionOf(def: AppDefinition, table: TableDef, relationId: string): ResolvedVia | undefined {
  const r = (def.relations ?? []).find((x) => x.id === relationId);
  if (!r) return undefined;
  if (r.from.tableId === table.id) {
    const t = def.tables.find((x) => x.id === r.to.tableId);
    return t ? { relation: r, direction: 'lookup', table: t } : undefined;
  }
  if (r.to.tableId === table.id) {
    const t = def.tables.find((x) => x.id === r.from.tableId);
    return t ? { relation: r, direction: 'aggregate', table: t } : undefined;
  }
  return undefined;
}

export const fieldById = (def: AppDefinition, id: string): { table: TableDef; field: FieldDef } | undefined => {
  for (const t of def.tables) {
    const f = t.fields.find((x) => x.id === id);
    if (f) return { table: t, field: f };
  }
  return undefined;
};
