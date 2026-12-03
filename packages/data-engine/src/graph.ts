/**
 * Wissensgraph (Stufe G3, ADR-0032): Rohdaten je Tabelle – lebende Einträge mit Verknüpfungswerten (n:1)
 * und Markdown-Inhalten (für Wiki-Verweise). Begrenzt; Auswertung in der Anwendungsschicht.
 */
import type { SqlTx, SqlValue } from '@forge/ports';
import type { TableModel } from './model.ts';
import { recordLabels } from './relations.ts';
import { q } from './sql.ts';

export interface GraphRow {
  id: string;
  label: string;
  /** Feld-ID → Ziel-ID (n:1-Verknüpfungen). */
  refs: Record<string, string>;
  /** Feld-ID → Markdown-Text. */
  texts: Record<string, string>;
}

export async function graphRows(tx: SqlTx, tm: TableModel, opts: { refFields: readonly string[]; textFields: readonly string[]; limit: number }): Promise<GraphRow[]> {
  const cols = (ids: readonly string[]) =>
    ids.flatMap((id) => {
      const m = tm.fields.get(id);
      return m && m.storage.kind === 'column' ? [{ id, col: m.storage.column }] : [];
    });
  const refs = cols(opts.refFields);
  const texts = cols(opts.textFields);
  const select = ['id', ...refs.map((r, i) => `${q(r.col)} AS r${i}`), ...texts.map((t, i) => `${q(t.col)} AS t${i}`)];
  const rows = await tx.all<Record<string, SqlValue>>(
    `SELECT ${select.join(', ')} FROM ${q(tm.sqlName)} WHERE _deleted_at IS NULL ORDER BY _updated_at DESC LIMIT ?`,
    [Math.max(0, Math.min(opts.limit, 10_000))],
  );
  const labels = await recordLabels(tx, tm, rows.map((r) => String(r.id)));
  return rows.map((r) => {
    const id = String(r.id);
    const out: GraphRow = { id, label: labels[id] ?? '(ohne Namen)', refs: {}, texts: {} };
    refs.forEach((f, i) => {
      const v = r[`r${i}`];
      if (typeof v === 'string' && v) out.refs[f.id] = v;
    });
    texts.forEach((f, i) => {
      const v = r[`t${i}`];
      if (typeof v === 'string' && v.includes('[[')) out.texts[f.id] = v;
    });
    return out;
  });
}
