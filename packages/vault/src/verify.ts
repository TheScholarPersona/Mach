/**
 * Prüfung eines Backups VOR dem Wiederherstellen (docs/architecture/09 §4):
 * ZIP lesbar → Manifest → Prüfsummen → Versionen → SQLite in temporärer Datenbank: integrity_check,
 * foreign_key_check, Definitionen, Anzahl Datensätze je Tabelle = Zeilen im JSON-Export.
 */
import { PLATFORM_SCHEMA_VERSION, buildAppModel, integrityCheck,
  listBlobMeta, listRecordsForExport, listRevisions, migratePlatform } from '@forge/data-engine';
import { loadDefinition } from '@forge/definition';
import type { StoragePort } from '@forge/ports';
import { BACKUP_FORMAT, BACKUP_FORMAT_VERSION, MAX_BACKUP_UNCOMPRESSED_BYTES, type BackupManifest } from './format.ts';
import { fromText, sha256Bytes, unzip } from './zip.ts';

export interface BackupVerification {
  ok: boolean;
  errors: string[];
  warnings: string[];
  manifest?: BackupManifest;
  /** Geprüfte SQLite-Datei (nur bei ok). */
  sqlite?: Uint8Array;
  /** Geprüfte Dateien (Name = SHA-256 des Inhalts), nur bei ok. */
  blobs?: Record<string, Uint8Array>;
  summary?: { createdAt: string; workspaceName: string; apps: { name: string; tables: { name: string; records: number }[] }[]; sizeBytes: number };
}

export interface VerifyOptions {
  /** Liefert eine leere, geöffnete Datenbank für die Prüfung (z. B. im Arbeitsspeicher). */
  openTempStorage: () => Promise<StoragePort>;
}

export async function verifyBackup(bytes: Uint8Array, opts: VerifyOptions): Promise<BackupVerification> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const fail = (msg: string): BackupVerification => ({ ok: false, errors: [...errors, msg], warnings });

  let files: Record<string, Uint8Array>;
  try {
    files = unzip(bytes, MAX_BACKUP_UNCOMPRESSED_BYTES);
  } catch (e) {
    return fail(`Datei ist kein lesbares Backup (ZIP): ${(e as Error).message}`);
  }
  const manifestBytes = files['manifest.json'];
  if (!manifestBytes) return fail('manifest.json fehlt – keine CUONG-OS-Sicherung');
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(fromText(manifestBytes)) as BackupManifest;
  } catch {
    return fail('manifest.json ist kein gültiges JSON');
  }
  if (manifest.format !== BACKUP_FORMAT) return fail('Keine CUONG-OS-Sicherung (format ≠ forge.backup)');
  if (manifest.formatVersion > BACKUP_FORMAT_VERSION) return fail(`Backup-Format ${manifest.formatVersion} ist neuer als diese CUONG-OS-Version – bitte CUONG OS aktualisieren`);
  if (manifest.encryption !== null) return fail('Verschlüsselte Backups werden von dieser Version noch nicht unterstützt');
  if (manifest.platformSchemaVersion > PLATFORM_SCHEMA_VERSION) return fail('Backup stammt von einer neueren CUONG-OS-Version – bitte CUONG OS aktualisieren');

  for (const [path, meta] of Object.entries(manifest.files ?? {})) {
    const f = files[path];
    if (!f) errors.push(`Datei fehlt: ${path}`);
    else if (f.byteLength !== meta.size || sha256Bytes(f) !== meta.sha256) errors.push(`Prüfsumme falsch (beschädigt oder verändert): ${path}`);
  }
  const blobs: Record<string, Uint8Array> = {};
  for (const [path, meta] of Object.entries(manifest.files ?? {})) {
    if (!path.startsWith('blobs/')) continue;
    const name = path.slice(6);
    if (!/^[0-9a-f]{64}$/.test(name) || name !== meta.sha256) errors.push(`Dateiname passt nicht zum Inhalt: ${path}`);
    else if (files[path]) blobs[name] = files[path]!;
  }
  if (manifest.missingBlobs?.length) warnings.push(`${manifest.missingBlobs.length} Dateien fehlten schon beim Erstellen des Backups`);
  for (const path of Object.keys(files)) if (path !== 'manifest.json' && !(path in (manifest.files ?? {}))) warnings.push(`Unbekannte Zusatzdatei ignoriert: ${path}`);
  const sqlite = files['workspace.sqlite'];
  if (!sqlite) errors.push('workspace.sqlite fehlt');
  if (errors.length || !sqlite) return { ok: false, errors, warnings, manifest };

  // Inhaltliche Prüfung in einer temporären Datenbank – der aktuelle Workspace bleibt unberührt.
  const temp = await opts.openTempStorage();
  try {
    await temp.restore(sqlite);
    const migrated = await migratePlatform(temp);
    if (!migrated.ok) return fail(migrated.error.message);
    if (migrated.value.from < migrated.value.to) warnings.push(`Backup wird beim Wiederherstellen von Plattformschema ${migrated.value.from} auf ${migrated.value.to} aktualisiert`);
    const result = await temp.transaction(async (tx) => {
      const registered = await listBlobMeta(tx);
      const absent = registered.filter((b) => !blobs[b.sha256] && !manifest.missingBlobs?.includes(b.sha256)).length;
      if (absent) warnings.push(`${absent} registrierte Dateien sind nicht im Backup enthalten (Backup ohne Dateien erstellt?)`);
      const ic = await integrityCheck(tx);
      if (ic.integrity.join() !== 'ok') errors.push(`SQLite-Integritätsprüfung: ${ic.integrity.slice(0, 3).join('; ')}`);
      if (ic.foreignKeys) errors.push(`${ic.foreignKeys} verwaiste Verweise (foreign_key_check)`);
      const apps = [];
      for (const rev of (await listRevisions(tx)).filter((r) => r.active)) {
        const loaded = loadDefinition(rev.definition);
        if (!loaded.definition) {
          errors.push(`Definition der App „${rev.appKey}“ ist ungültig`);
          continue;
        }
        const model = buildAppModel(loaded.definition);
        const tables = [];
        for (const tm of model.tables.values()) {
          const n = (await listRecordsForExport(tx, tm)).length;
          const nd = files[`export/apps/${rev.appKey}/data/${tm.table.key}.ndjson`];
          const lines = nd ? fromText(nd).split('\n').filter(Boolean).length : -1;
          if (lines === -1) warnings.push(`JSON-Export für „${tm.table.name}“ fehlt`);
          else if (lines !== n) errors.push(`„${tm.table.name}“: ${n} Datensätze in SQLite, aber ${lines} im JSON-Export`);
          tables.push({ name: tm.table.name, records: n });
        }
        apps.push({ name: loaded.definition.app.name, tables });
      }
      return apps;
    }, 'read');
    if (errors.length) return { ok: false, errors, warnings, manifest };
    return { ok: true, errors, warnings, manifest, sqlite, blobs, summary: { createdAt: manifest.createdAt, workspaceName: manifest.workspaceName, apps: result, sizeBytes: sqlite.byteLength } };
  } catch (e) {
    return fail(`SQLite-Datei nicht lesbar: ${(e as Error).message}`);
  } finally {
    await temp.close();
  }
}
