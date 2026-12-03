/**
 * Zeitstrahl (Stufe G2, ADR-0031): Lesefunktionen über das Journal (jede Änderung steht dort, Regel 7).
 * Keine neue Struktur; Rückgängig-Markierungen und Verknüpfungs-Einträge werden nicht gezeigt.
 */
import { parseHlc } from '@forge/foundation';
import type { SqlTx, SqlValue } from '@forge/ports';
import type { TableModel } from './model.ts';
import { placeholders, q } from './sql.ts';

export type TimelineKind = 'record.insert' | 'record.update' | 'record.delete' | 'record.restore' | 'record.purge' | 'definition.publish';
export const TIMELINE_KINDS: readonly TimelineKind[] = ['record.insert', 'record.update', 'record.delete', 'record.restore', 'record.purge', 'definition.publish'];

export interface JournalEvent {
  /** Position im Journal (zum Weiterblättern). */
  seq: number;
  /** Zeitpunkt (ISO). */
  at: string;
  actor: string;
  txId: string;
  kind: TimelineKind;
  appId: string;
  tableId: string | null;
  recordId: string | null;
  /** Geänderte bzw. gesetzte Felder (Anlegen/Ändern). */
  fields: string[];
  /** Revision bei Veröffentlichungen. */
  revision: number | null;
}

const isoOf = (hlc: string) => {
  const t = parseHlc(hlc);
  return t.ok ? new Date(t.value.ms).toISOString() : '';
};

/** Journal-Einträge, neueste zuerst; `beforeSeq` blättert weiter. */
export async function journalEvents(tx: SqlTx, opts: { appIds: readonly string[]; kinds?: readonly TimelineKind[]; beforeSeq?: number; limit?: number; tableId?: string; recordId?: string }): Promise<JournalEvent[]> {
  if (!opts.appIds.length) return [];
  const kinds = (opts.kinds?.length ? opts.kinds : TIMELINE_KINDS).filter((k) => TIMELINE_KINDS.includes(k));
  if (!kinds.length) return [];
  const where = [`app_id IN (${placeholders(opts.appIds.length)})`, `kind IN (${placeholders(kinds.length)})`];
  const params: SqlValue[] = [...opts.appIds, ...kinds];
  if (opts.beforeSeq !== undefined) {
    where.push('seq < ?');
    params.push(opts.beforeSeq);
  }
  if (opts.tableId) {
    where.push('table_id = ?');
    params.push(opts.tableId);
  }
  if (opts.recordId) {
    where.push('record_id = ?');
    params.push(opts.recordId);
  }
  params.push(Math.min(Math.max(opts.limit ?? 50, 1), 500));
  const rows = await tx.all<{ seq: number; hlc: string; actor: string; tx_id: string; kind: TimelineKind; app_id: string; table_id: string | null; record_id: string | null; f: string | null; rev: number | null }>(
    `SELECT seq, hlc, actor, tx_id, kind, app_id, table_id, record_id,
            CASE WHEN kind IN ('record.insert', 'record.update') THEN (SELECT json_group_array(key) FROM json_each(payload, '$.values')) END AS f,
            CASE WHEN kind = 'definition.publish' THEN json_extract(payload, '$.revision') END AS rev
       FROM _forge_journal WHERE ${where.join(' AND ')} ORDER BY seq DESC LIMIT ?`,
    params,
  );
  return rows.map((r) => ({
    seq: Number(r.seq),
    at: isoOf(r.hlc),
    actor: r.actor,
    txId: r.tx_id,
    kind: r.kind,
    appId: r.app_id,
    tableId: r.table_id,
    recordId: r.record_id,
    fields: r.f ? (JSON.parse(r.f) as string[]) : [],
    revision: r.rev === null ? null : Number(r.rev),
  }));
}

export interface RecordChange {
  seq: number;
  at: string;
  actor: string;
  txId: string;
  kind: Exclude<TimelineKind, 'definition.publish'>;
  /** Werte nach der Änderung (JSON-Zellen) und – bei Änderungen – vorher. */
  values: Record<string, unknown>;
  before: Record<string, unknown>;
}

/** Verlauf eines Datensatzes mit Werten vorher/nachher, neueste zuerst. */
export async function recordChanges(tx: SqlTx, tableId: string, recordId: string, limit = 100): Promise<RecordChange[]> {
  const rows = await tx.all<{ seq: number; hlc: string; actor: string; tx_id: string; kind: RecordChange['kind']; payload: string }>(
    `SELECT seq, hlc, actor, tx_id, kind, payload FROM _forge_journal
      WHERE table_id = ? AND record_id = ? AND kind IN ('record.insert', 'record.update', 'record.delete', 'record.restore', 'record.purge')
      ORDER BY seq DESC LIMIT ?`,
    [tableId, recordId, Math.min(Math.max(limit, 1), 500)],
  );
  return rows.map((r) => {
    let p: { values?: Record<string, unknown>; before?: Record<string, unknown> } = {};
    try {
      p = JSON.parse(r.payload) as typeof p;
    } catch {
      p = {};
    }
    return { seq: Number(r.seq), at: isoOf(r.hlc), actor: r.actor, txId: r.tx_id, kind: r.kind, values: p.values ?? {}, before: p.before ?? {} };
  });
}

/** Welche der Datensätze leben noch, welche liegen im Papierkorb (fehlende = endgültig gelöscht)? */
export async function recordStates(tx: SqlTx, tm: TableModel, ids: readonly string[]): Promise<Map<string, 'alive' | 'trash'>> {
  const out = new Map<string, 'alive' | 'trash'>();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const rows = await tx.all<{ id: string; d: SqlValue }>(`SELECT id, _deleted_at AS d FROM ${q(tm.sqlName)} WHERE id IN (${placeholders(chunk.length)})`, chunk);
    for (const r of rows) out.set(r.id, r.d === null ? 'alive' : 'trash');
  }
  return out;
}
