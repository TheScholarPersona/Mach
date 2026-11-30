/**
 * Nexus-Startseite (Stufe E2): app-übergreifende Lesefunktionen.
 * „Zuletzt bearbeitet“ kommt aus dem Journal (jede Datenänderung steht dort, Regel 7); gezeigt werden nur lebende Einträge.
 */
import { parseHlc } from '@forge/foundation';
import type { SqlTx, SqlValue } from '@forge/ports';
import type { AppModel } from './model.ts';
import { recordLabels } from './relations.ts';
import { placeholders, q } from './sql.ts';

export interface RecentRecord {
  appId: string;
  tableId: string;
  recordId: string;
  title: string;
  /** Letzte Änderung des Datensatzes (ISO). */
  updatedAt: string;
  /** Letzte Aktion im Journal (record.create, record.update, record.restore …). */
  lastKind: string;
}

export interface TableStat {
  tableId: string;
  name: string;
  /** Lebende Einträge. */
  count: number;
}

/** Zuletzt geänderte Datensätze über alle übergebenen Apps (ohne Papierkorb und endgültig Gelöschtes). */
export async function recentRecords(tx: SqlTx, models: readonly AppModel[], limit = 12): Promise<RecentRecord[]> {
  const byApp = new Map(models.map((m) => [m.def.app.id, m] as const));
  if (!byApp.size) return [];
  const appIds = [...byApp.keys()];
  // Mehr holen als gebraucht: Einträge im Papierkorb fallen danach heraus
  const rows = await tx.all<{ app_id: string; table_id: string; record_id: string; s: number; kind: string }>(
    `SELECT g.app_id, g.table_id, g.record_id, g.s, j.kind
       FROM (SELECT app_id, table_id, record_id, max(seq) AS s
               FROM _forge_journal
              WHERE record_id IS NOT NULL AND kind LIKE 'record.%' AND app_id IN (${placeholders(appIds.length)})
              GROUP BY table_id, record_id
              ORDER BY s DESC
              LIMIT ?) AS g
       JOIN _forge_journal AS j ON j.seq = g.s
      ORDER BY g.s DESC`,
    [...appIds, Math.min(limit * 4, 400)],
  );
  // Je Tabelle prüfen, welche noch leben, und Anzeigenamen holen
  const byTable = new Map<string, typeof rows>();
  for (const r of rows) byTable.set(r.table_id, [...(byTable.get(r.table_id) ?? []), r]);
  const alive = new Map<string, { updatedAt: string; title: string }>();
  for (const [tableId, rs] of byTable) {
    const model = byApp.get(rs[0]!.app_id);
    const tm = model?.tables.get(tableId);
    if (!tm || tm.table.archived) continue;
    const ids = rs.map((r) => r.record_id);
    const live = await tx.all<{ id: string; u: SqlValue }>(`SELECT id, _updated_at AS u FROM ${q(tm.sqlName)} WHERE id IN (${placeholders(ids.length)}) AND _deleted_at IS NULL`, ids);
    const labels = await recordLabels(tx, tm, live.map((x) => x.id));
    for (const x of live) alive.set(`${tableId}:${x.id}`, { updatedAt: String(x.u), title: labels[x.id] ?? '(ohne Namen)' });
  }
  const out: RecentRecord[] = [];
  for (const r of rows) {
    const a = alive.get(`${r.table_id}:${r.record_id}`);
    if (!a) continue;
    out.push({ appId: r.app_id, tableId: r.table_id, recordId: r.record_id, title: a.title, updatedAt: a.updatedAt, lastKind: r.kind });
    if (out.length >= limit) break;
  }
  return out;
}

/** Anzahl lebender Einträge je (nicht archivierter) Tabelle einer App. */
export async function tableStats(tx: SqlTx, model: AppModel): Promise<TableStat[]> {
  const out: TableStat[] = [];
  for (const tm of model.tables.values()) {
    if (tm.table.archived) continue;
    const [r] = await tx.all<{ n: number }>(`SELECT count(*) AS n FROM ${q(tm.sqlName)} WHERE _deleted_at IS NULL`);
    out.push({ tableId: tm.table.id, name: tm.table.name, count: Number(r?.n ?? 0) });
  }
  return out;
}

/** Zeitpunkt der letzten Datenänderung einer App (ISO) oder null. */
export async function lastChangeAt(tx: SqlTx, appId: string): Promise<string | null> {
  const [r] = await tx.all<{ hlc: string | null }>("SELECT max(hlc) AS hlc FROM _forge_journal WHERE app_id = ? AND kind LIKE 'record.%'", [appId]);
  if (!r?.hlc) return null;
  const t = parseHlc(r.hlc);
  return t.ok ? new Date(t.value.ms).toISOString() : null;
}

/** Anzahl lebender Einträge und Papierkorb (ohne endgültig Gelöschtes) über alle Apps – für den Systemzustand. */
export async function recordAndTrashStats(tx: SqlTx, models: readonly AppModel[]): Promise<{ records: number; trash: number; oldestTrashAt: string | null }> {
  let records = 0;
  let trash = 0;
  let oldest: string | null = null;
  for (const m of models)
    for (const tm of m.tables.values()) {
      const [r] = await tx.all<{ alive: number; trash: number; oldest: string | null }>(
        `SELECT sum(_deleted_at IS NULL) AS alive,
                sum(_deleted_at IS NOT NULL AND json_extract(_field_hlc, '$._purged') IS NULL) AS trash,
                min(CASE WHEN _deleted_at IS NOT NULL AND json_extract(_field_hlc, '$._purged') IS NULL THEN _deleted_at END) AS oldest
           FROM ${q(tm.sqlName)}`,
      );
      records += Number(r?.alive ?? 0);
      trash += Number(r?.trash ?? 0);
      if (r?.oldest && (!oldest || r.oldest < oldest)) oldest = r.oldest;
    }
  return { records, trash, oldestTrashAt: oldest };
}
