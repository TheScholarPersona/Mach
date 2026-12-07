/**
 * Verknüpfungen lesen (Stufe A, Version 0.3): eingehende Verweise, Anzeigenamen, Auswahllisten.
 * Schreiben erfolgt über das Referenzfeld wie bei jedem anderen Feld (records.ts).
 */
import type { SqlTx, SqlValue } from '@forge/ports';
import type { AppModel, FieldModel, TableModel } from './model.ts';
import { q } from './sql.ts';

export interface IncomingReference {
  tm: TableModel;
  field: FieldModel;
  onDelete: 'restrict' | 'set_null' | 'cascade';
  ids: string[];
}

/** Lebende Datensätze (in derselben App), die auf `recordId` in `tableId` verweisen. */
export async function findIncoming(tx: SqlTx, model: AppModel, tableId: string, recordId: string): Promise<IncomingReference[]> {
  const out: IncomingReference[] = [];
  for (const tm of model.tables.values()) {
    for (const m of tm.ordered) {
      if (m.field.type !== 'reference' || !m.relation || m.relation.to.tableId !== tableId) continue;
      let rows: { id: string }[];
      if (m.storage.kind === 'column') rows = await tx.all<{ id: string }>(`SELECT id FROM ${q(tm.sqlName)} WHERE ${q(m.storage.column)} = ? AND _deleted_at IS NULL`, [recordId]);
      // n:m (ADR-0057): lebende Einträge mit einer aktiven Zuordnung
      else if (m.storage.kind === 'link') rows = await tx.all<{ id: string }>(`SELECT t.id FROM ${q(m.storage.linkTable)} l JOIN ${q(tm.sqlName)} t ON t.id = l.left_id AND t._deleted_at IS NULL WHERE l.right_id = ? AND l._deleted_at IS NULL`, [recordId]);
      else continue;
      if (rows.length) out.push({ tm, field: m, onDelete: m.relation.onDelete ?? 'restrict', ids: rows.map((r) => r.id) });
    }
  }
  return out;
}

/** Anzeigename eines Datensatzes = formatierter Wert des Primärfelds. */
export async function recordLabels(tx: SqlTx, tm: TableModel, ids: readonly string[], locale = 'de-DE', fieldId = tm.table.primaryFieldId): Promise<Record<string, string>> {
  const primary = tm.fields.get(fieldId);
  const out: Record<string, string> = {};
  if (!primary || primary.field.archived || primary.storage.kind !== 'column' || !ids.length) return out;
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 500) {
    const chunk = unique.slice(i, i + 500);
    const rows = await tx.all<{ id: string; v: SqlValue }>(`SELECT id, ${q(primary.storage.column)} AS v FROM ${q(tm.sqlName)} WHERE id IN (${chunk.map(() => '?').join(', ')})`, chunk);
    for (const r of rows) {
      const v = primary.module.fromSql(r.v, primary.spec);
      out[r.id] = v.ok && v.value !== null ? primary.module.format(v.value, primary.spec, { locale }) : fieldId === tm.table.primaryFieldId ? '(ohne Namen)' : '';
    }
  }
  return out;
}

/** Auswahlliste für Verknüpfungsfelder: lebende Datensätze, nach Primärfeld sortiert, optional gefiltert. */
export async function recordOptions(tx: SqlTx, tm: TableModel, opts: { details?: boolean; search?: string; limit?: number; locale?: string } = {}): Promise<{ id: string; label: string }[]> {
  const primary = tm.fields.get(tm.table.primaryFieldId);
  if (!primary || primary.storage.kind !== 'column') return [];
  const col = q(primary.storage.column);
  const limit = Math.min(opts.limit ?? 500, 2000);
  const params: SqlValue[] = [];
  let where = '_deleted_at IS NULL';
  const details = opts.details ? tm.ordered.filter(m => !m.field.archived && m !== primary && ['text', 'email', 'phone', 'url', 'integer'].includes(m.field.type) && m.storage.kind === 'column') : [];
  if (opts.search?.trim()) {
    const pattern = `%${opts.search.trim().replace(/[\\%_]/g, c => `\\${c}`)}%`;
    const terms = [primary, ...details].flatMap(m => m.storage.kind === 'column' ? [`CAST(${q(m.storage.column)} AS TEXT) LIKE ? ESCAPE '\\'`] : []);
    where += ' AND (' + terms.join(' OR ') + ')';
    params.push(...terms.map(() => pattern));
  }
  params.push(limit);
  const fields = [primary, ...details];
  const columns = fields.flatMap(m => m.storage.kind === 'column' ? [q(m.storage.column)] : []);
  const rows = await tx.all<Record<string, SqlValue>>(`SELECT id, ${columns.join(', ')} FROM ${q(tm.sqlName)} WHERE ${where} ORDER BY ${col} ASC NULLS LAST, id LIMIT ?`, params);
  return rows.map(row => {
    const parts = fields.flatMap(m => {
      if (m.storage.kind !== 'column') return [];
      const value = m.module.fromSql(row[m.storage.column] ?? null, m.spec);
      if (!value.ok || value.value === null) return m === primary ? ['(ohne Namen)'] : [];
      const text = m.module.format(value.value, m.spec, { locale: opts.locale ?? 'de-DE' });
      return [m === primary ? text : m.field.label + ': ' + text];
    });
    return { id: String(row.id), label: parts.join(' · ') };
  });
}
