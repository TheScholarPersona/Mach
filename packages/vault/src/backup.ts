import type { CanonicalValue, JsonCell } from '@forge/field-types';
import {
  PLATFORM_SCHEMA_VERSION,
  buildAppModel,
  journalHighWatermark,
  listBlobMeta,
  listRecordsForExport,
  listRevisions,
  type RecordData,
  type TableModel,
  type Workspace,
} from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import type { BlobPort } from '@forge/ports';
import { BACKUP_EXTENSION, BACKUP_FORMAT, BACKUP_FORMAT_VERSION, README_TEXT, type BackupManifest } from './format.ts';
import { sha256Bytes, text, zip } from './zip.ts';

/** Ein Datensatz als JSON-Zeile: Werte nach Feld-Key, in der offenen JSON-Darstellung des Feldtyps. */
export function recordToJson(tm: TableModel, r: RecordData): Record<string, unknown> {
  const values: Record<string, JsonCell> = {};
  for (const m of tm.ordered) {
    if (m.storage.kind !== 'column') continue;
    values[m.field.key] = m.module.toJson((r.values[m.field.id] ?? null) as CanonicalValue | null, m.spec);
  }
  return { id: r.id, createdAt: r.createdAt, updatedAt: r.updatedAt, version: r.version, deletedAt: r.deletedAt, values };
}

export interface CreatedBackup {
  bytes: Uint8Array;
  manifest: BackupManifest;
  fileName: string;
}

async function collect(ws: Workspace) {
  return ws.storage.transaction(async (tx) => {
    const revisions = await listRevisions(tx);
    const watermark = await journalHighWatermark(tx);
    const apps: { def: AppDefinition; tables: { tm: TableModel; records: RecordData[] }[] }[] = [];
    for (const rev of revisions.filter((r) => r.active)) {
      const def = JSON.parse(rev.definition) as AppDefinition;
      const model = buildAppModel(def);
      const tables = [];
      for (const tm of model.tables.values()) tables.push({ tm, records: await listRecordsForExport(tx, tm) });
      apps.push({ def, tables });
    }
    return { revisions, watermark, apps };
  }, 'read');
}

/** `blobs`: Blob-Store – registrierte Dateien kommen als `blobs/<sha256>` ins Paket (ADR-0017). */
export async function createBackup(ws: Workspace, opts: { forgeVersion: string; blobs?: BlobPort }): Promise<CreatedBackup> {
  // JSON-Export und SQLite-Schnappschuss müssen denselben Stand zeigen. Ändert sich das Journal zwischen
  // beiden (gleichzeitiger Schreibvorgang), wird neu gesammelt.
  let collected = await collect(ws);
  let sqlite = await ws.storage.snapshot();
  for (let attempt = 0; ; attempt++) {
    const after = await ws.storage.transaction(journalHighWatermark, 'read');
    if (after === collected.watermark) break;
    if (attempt >= 5) throw new Error('Backup nicht möglich: Daten ändern sich fortlaufend');
    collected = await collect(ws);
    sqlite = await ws.storage.snapshot();
  }

  const files: Record<string, Uint8Array> = {
    'workspace.sqlite': sqlite,
    'README.txt': text(README_TEXT),
    'export/workspace.json': text(JSON.stringify({ id: ws.id, name: ws.name, apps: collected.apps.map((a) => ({ id: a.def.app.id, key: a.def.app.key, name: a.def.app.name })) }, null, 2)),
  };
  const missingBlobs: string[] = [];
  if (opts.blobs) {
    for (const b of await ws.storage.transaction(listBlobMeta, 'read')) {
      const bytes = await opts.blobs.get(b.sha256);
      if (bytes) files[`blobs/${b.sha256}`] = bytes;
      else missingBlobs.push(b.sha256);
    }
  }
  for (const rev of collected.revisions) files[`export/apps/${rev.appKey}/revisions/${rev.revision}.json`] = text(JSON.stringify(JSON.parse(rev.definition), null, 2));
  for (const a of collected.apps) {
    files[`export/apps/${a.def.app.key}/definition.json`] = text(JSON.stringify(a.def, null, 2));
    for (const { tm, records } of a.tables) {
      files[`export/apps/${a.def.app.key}/data/${tm.table.key}.ndjson`] = text(records.map((r) => JSON.stringify(recordToJson(tm, r))).join('\n') + (records.length ? '\n' : ''));
    }
  }

  const createdAt = ws.nowIso();
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    createdAt,
    forgeVersion: opts.forgeVersion,
    platformSchemaVersion: PLATFORM_SCHEMA_VERSION,
    workspaceId: ws.id,
    workspaceName: ws.name,
    deviceId: ws.deviceId,
    journalHighWatermark: collected.watermark,
    encryption: null,
    ...(missingBlobs.length ? { missingBlobs } : {}),
    apps: collected.apps.map((a) => ({
      id: a.def.app.id,
      key: a.def.app.key,
      name: a.def.app.name,
      activeRevision: a.def.app.revision,
      tables: a.tables.map(({ tm, records }) => ({ id: tm.table.id, key: tm.table.key, name: tm.table.name, records: records.length })),
    })),
    files: Object.fromEntries(Object.entries(files).map(([p, b]) => [p, { sha256: sha256Bytes(b), size: b.byteLength }])),
  };
  const bytes = zip({ 'manifest.json': text(JSON.stringify(manifest, null, 2)), ...files });
  const stamp = createdAt.slice(0, 19).replace(/[:T]/g, '-');
  return { bytes, manifest, fileName: `forge-${ws.name.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}-${stamp}${BACKUP_EXTENSION}` };
}
