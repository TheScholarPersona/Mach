/**
 * Metadaten des Blob-Stores (Stufe F1, ADR-0016/ADR-0027): Tabelle _forge_blob (Plattform-Migration 1).
 * Die Bytes liegen außerhalb von SQLite (BlobPort). Aufräumen nur nach Referenzprüfung und Karenzzeit.
 */
import { blobsOf } from '@forge/field-types';
import type { SqlTx } from '@forge/ports';
import type { AppModel } from './model.ts';
import { q } from './sql.ts';

export interface BlobMeta {
  sha256: string;
  size: number;
  mime: string;
  createdAt: string;
}

export async function registerBlob(tx: SqlTx, b: BlobMeta): Promise<void> {
  await tx.run('INSERT OR IGNORE INTO _forge_blob (sha256, size, mime_type, created_at) VALUES (?, ?, ?, ?)', [b.sha256, b.size, b.mime, b.createdAt]);
}

export async function listBlobMeta(tx: SqlTx): Promise<BlobMeta[]> {
  const rows = await tx.all<{ sha256: string; size: number; mime_type: string; created_at: string }>('SELECT sha256, size, mime_type, created_at FROM _forge_blob ORDER BY created_at, sha256');
  return rows.map((r) => ({ sha256: r.sha256, size: Number(r.size), mime: r.mime_type, createdAt: r.created_at }));
}

export async function deleteBlobMeta(tx: SqlTx, sha256: string): Promise<void> {
  await tx.run('DELETE FROM _forge_blob WHERE sha256 = ?', [sha256]);
}

/** Dateien, auf die Einträge verweisen (lebend UND Papierkorb – Wiederherstellen muss funktionieren). */
export async function referencedBlobs(tx: SqlTx, models: readonly AppModel[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const m of models)
    for (const tm of m.tables.values())
      for (const f of tm.ordered) {
        if ((f.field.type !== 'file' && f.field.type !== 'image') || f.storage.kind !== 'column') continue;
        const col = q(f.storage.column);
        for (const r of await tx.all<{ v: string }>(`SELECT ${col} AS v FROM ${q(tm.sqlName)} WHERE ${col} IS NOT NULL`)) {
          for (const sha of blobsOf(JSON.parse(r.v))) out.add(sha);
        }
      }
  return out;
}

/**
 * Kandidaten zum Aufräumen: nicht referenziert, älter als die Karenzzeit und auch im Journal nicht mehr erwähnt
 * (sonst könnte „Rückgängig“ einen Verweis auf eine gelöschte Datei wiederherstellen).
 */
export async function unusedBlobs(tx: SqlTx, models: readonly AppModel[], olderThanIso: string): Promise<BlobMeta[]> {
  const used = await referencedBlobs(tx, models);
  const out: BlobMeta[] = [];
  for (const b of await listBlobMeta(tx)) {
    if (used.has(b.sha256) || b.createdAt >= olderThanIso) continue;
    const [j] = await tx.all('SELECT 1 AS x FROM _forge_journal WHERE instr(payload, ?) > 0 LIMIT 1', [b.sha256]);
    if (!j) out.push(b);
  }
  return out;
}

/**
 * Eingebettete Dateiinhalte (ADR-0065): Nur in einer gespeicherten .sqlite3-Datei, damit sie wirklich alles enthält.
 * Im Browser liegen die Bytes weiter im Blob-Store; beim Öffnen werden sie entnommen und die Tabelle entfernt.
 */
export const EMBEDDED_BLOB_TABLE = '_forge_blob_content';

export async function writeEmbeddedBlobs(tx: SqlTx, items: readonly { sha256: string; bytes: Uint8Array }[]): Promise<void> {
  await tx.run(`CREATE TABLE IF NOT EXISTS ${EMBEDDED_BLOB_TABLE} (sha256 TEXT PRIMARY KEY NOT NULL CHECK (length(sha256) = 64), data BLOB NOT NULL) STRICT`);
  for (const it of items) await tx.run(`INSERT OR REPLACE INTO ${EMBEDDED_BLOB_TABLE} (sha256, data) VALUES (?, ?)`, [it.sha256, it.bytes]);
}

/** Eingebettete Dateien lesen; ohne Tabelle eine leere Liste. */
export async function readEmbeddedBlobs(tx: SqlTx): Promise<{ sha256: string; bytes: Uint8Array }[]> {
  const has = await tx.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", [EMBEDDED_BLOB_TABLE]);
  if (!has.length) return [];
  const rows = await tx.all<{ sha256: string; data: Uint8Array }>(`SELECT sha256, data FROM ${EMBEDDED_BLOB_TABLE} ORDER BY sha256`);
  return rows.map((r) => ({ sha256: r.sha256, bytes: r.data instanceof Uint8Array ? r.data : new Uint8Array() }));
}

export async function dropEmbeddedBlobs(tx: SqlTx): Promise<void> {
  await tx.run(`DROP TABLE IF EXISTS ${EMBEDDED_BLOB_TABLE}`);
}
