/**
 * Lesefunktionen für Backup und Export (@forge/vault). SQL bleibt in der Data Engine (AGENTS.md Regel 3).
 */
import type { SqlTx, SqlValue } from '@forge/ports';
import type { AppModel, TableModel } from './model.ts';
import { rowToRecord, selectList, type RecordData } from './records.ts';
import { q } from './sql.ts';
import type { Workspace } from './workspace.ts';

export interface StoredRevision {
  appId: string;
  appKey: string;
  revision: number;
  status: string;
  active: boolean;
  definition: string;
  sha256: string;
  createdAt: string;
  source: string;
}

export async function listRevisions(tx: SqlTx): Promise<StoredRevision[]> {
  const rows = await tx.all<Record<string, SqlValue>>(
    `SELECT r.app_id, a.key, r.revision, r.status, (a.active_revision = r.revision) AS active, r.definition, r.sha256, r.created_at, r.source
     FROM _forge_app_revision r JOIN _forge_app a ON a.id = r.app_id ORDER BY a.created_at, r.revision`,
  );
  return rows.map((r) => ({
    appId: String(r.app_id),
    appKey: String(r.key),
    revision: Number(r.revision),
    status: String(r.status),
    active: Number(r.active) === 1,
    definition: String(r.definition),
    sha256: String(r.sha256),
    createdAt: String(r.created_at),
    source: String(r.source),
  }));
}

/** Alle Datensätze inkl. Papierkorb, ohne endgültig gelöschte Tombstones, stabil nach ID sortiert. */
export async function listRecordsForExport(tx: SqlTx, tm: TableModel): Promise<RecordData[]> {
  const rows = await tx.all<Record<string, SqlValue>>(`SELECT ${selectList(tm)} FROM ${q(tm.sqlName)} WHERE json_extract(_field_hlc, '$._purged') IS NULL ORDER BY id`);
  return rows.map((r) => rowToRecord(tm, r));
}

export async function journalHighWatermark(tx: SqlTx): Promise<string | null> {
  const [r] = await tx.all<{ hlc: string | null }>('SELECT max(hlc) AS hlc FROM _forge_journal');
  return r?.hlc ?? null;
}

export async function integrityCheck(tx: SqlTx): Promise<{ integrity: string[]; foreignKeys: number }> {
  const integrity = (await tx.all<{ integrity_check: string }>('PRAGMA integrity_check')).map((r) => r.integrity_check);
  const fk = await tx.all('PRAGMA foreign_key_check');
  return { integrity, foreignKeys: fk.length };
}

export async function getWorkspaceSettings(ws: Workspace): Promise<Record<string, unknown>> {
  const [r] = await ws.storage.transaction((tx) => tx.all<{ settings: string }>('SELECT settings FROM _forge_workspace WHERE id = ?', [ws.id]), 'read');
  return r ? (JSON.parse(r.settings) as Record<string, unknown>) : {};
}

/** Einstellungen sind Metadaten des Workspace, keine Fachdaten – daher ohne Journal-Eintrag. */
export async function updateWorkspaceSettings(ws: Workspace, patch: Record<string, unknown>): Promise<void> {
  await ws.storage.transaction((tx) => tx.run('UPDATE _forge_workspace SET settings = json_patch(settings, ?) WHERE id = ?', [JSON.stringify(patch), ws.id]));
}

export interface SchemaReport {
  appId: string;
  /** Felder der Definition, deren Spalte in SQLite fehlt (schwerer Fehler). */
  missingColumns: { tableId: string; fieldId: string; label: string }[];
  /** Pflichtfelder mit leeren Werten in lebenden Datensätzen (Warnung, z. B. nach nachträglicher Pflicht). */
  requiredEmpty: { tableId: string; fieldId: string; label: string; count: number }[];
}

/** Abgleich Definition ↔ physisches Schema und Pflichtfelder (docs/architecture/03 §3). */
export async function schemaReport(tx: SqlTx, model: AppModel): Promise<SchemaReport> {
  const report: SchemaReport = { appId: model.def.app.id, missingColumns: [], requiredEmpty: [] };
  for (const tm of model.tables.values()) {
    const cols = new Set((await tx.all<{ name: string }>('SELECT name FROM pragma_table_info(?)', [tm.sqlName])).map((c) => c.name));
    for (const m of tm.ordered) {
      if (m.storage.kind !== 'column') continue;
      if (!cols.has(m.storage.column)) {
        report.missingColumns.push({ tableId: tm.table.id, fieldId: m.field.id, label: m.field.label });
        continue;
      }
      if (m.field.required && !m.field.archived) {
        const [r] = await tx.all<{ n: number }>(`SELECT count(*) AS n FROM ${q(tm.sqlName)} WHERE _deleted_at IS NULL AND ${q(m.storage.column)} IS NULL`);
        const n = Number(r?.n ?? 0);
        if (n) report.requiredEmpty.push({ tableId: tm.table.id, fieldId: m.field.id, label: m.field.label, count: n });
      }
    }
  }
  return report;
}
