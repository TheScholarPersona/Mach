/**
 * Rollup-Felder (ADR-0087) als korrelierte SQL-Unterabfragen. Werte werden nie gespeichert (nicht im Journal, nicht im Sync);
 * sie entstehen beim Lesen und lassen sich wie Spalten filtern und sortieren. Einträge im Papierkorb zählen nicht.
 */
import { rollupPath, type AppDefinition, type FieldDef, type RollupAggregate } from '@forge/definition';
import type { SqlTx, SqlValue } from '@forge/ports';
import type { CanonicalValue } from '@forge/field-types';
import type { TableModel } from './model.ts';
import type { RecordData } from './records.ts';
import { columnName, linkTableName, q, tableName } from './sql.ts';

const CHUNK = 500;

function aggregateSql(a: RollupAggregate, col: string): string {
  switch (a) {
    case 'count':
      return 'COUNT(*)';
    case 'count_values':
      return `COUNT(${col})`;
    case 'sum':
      return `COALESCE(SUM(${col}), 0)`;
    case 'min':
      return `MIN(${col})`;
    case 'max':
      return `MAX(${col})`;
    case 'count_true':
      return `COALESCE(SUM(${col} = 1), 0)`;
    case 'all_true':
      // Ohne verknüpfte Einträge: leer (nicht „Ja“)
      return `CASE WHEN COUNT(*) = 0 THEN NULL ELSE MIN(COALESCE(${col}, 0) = 1) END`;
    case 'any_true':
      return `COALESCE(MAX(${col} = 1), 0)`;
  }
}

/**
 * SQL-Ausdruck eines Rollup-Feldes, korreliert über `<Tabelle>.id` der äußeren Abfrage (`FROM <Tabelle>` ohne Alias).
 * Undefined, wenn die Definition nicht passt (die Definitionsprüfung meldet das vorher).
 */
export function rollupSql(def: AppDefinition, outerTableId: string, f: FieldDef): string | undefined {
  const o = f.options ?? {};
  if (typeof o.relationId !== 'string' || typeof o.aggregate !== 'string') return undefined;
  const path = rollupPath(def, outerTableId, o.relationId);
  if (!path) return undefined;
  const aggregate = o.aggregate as RollupAggregate;
  const col = aggregate === 'count' ? '' : `r.${q(columnName(String(o.fieldId)))}`;
  const outer = `${q(tableName(outerTableId))}.id`;
  const rows = `${q(tableName(path.tableId))} r`;
  const from =
    path.kind === 'children'
      ? `FROM ${rows} WHERE r._deleted_at IS NULL AND r.${q(columnName(path.fkFieldId))} = ${outer}`
      : path.side === 'left'
        ? `FROM ${q(linkTableName(path.relation.id))} l JOIN ${rows} ON r.id = l.right_id AND r._deleted_at IS NULL WHERE l.left_id = ${outer} AND l._deleted_at IS NULL`
        : `FROM ${q(linkTableName(path.relation.id))} l JOIN ${rows} ON r.id = l.left_id AND r._deleted_at IS NULL WHERE l.right_id = ${outer} AND l._deleted_at IS NULL`;
  return `(SELECT ${aggregateSql(aggregate, col)} ${from})`;
}

/** Ergänzt `values` um die Rollup-Werte (eine Abfrage je 500 Einträge). */
export async function attachRollups(tx: SqlTx, tm: TableModel, records: RecordData[]): Promise<RecordData[]> {
  const fields = tm.ordered.filter((m) => m.storage.kind === 'rollup' && !m.field.archived);
  if (!fields.length || !records.length) return records;
  const byId = new Map<string, Record<string, SqlValue>>();
  const ids = records.map((r) => r.id);
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const cols = fields.map((m, k) => `${(m.storage as { expr: string }).expr} AS ${q(`r${k}`)}`).join(', ');
    const rows = await tx.all<Record<string, SqlValue>>(`SELECT id, ${cols} FROM ${q(tm.sqlName)} WHERE id IN (${chunk.map(() => '?').join(', ')})`, chunk);
    for (const row of rows) byId.set(String(row.id), row);
  }
  return records.map((rec) => {
    const row = byId.get(rec.id);
    const values: Record<string, CanonicalValue | null> = { ...rec.values };
    fields.forEach((m, k) => {
      const r = m.module.fromSql(row?.[`r${k}`] ?? null, m.spec);
      values[m.field.id] = r.ok ? r.value : null;
    });
    return { ...rec, values };
  });
}
