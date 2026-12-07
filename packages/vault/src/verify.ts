/**
 * Prüfung eines Backups VOR dem Wiederherstellen (docs/architecture/09 §4):
 * ZIP lesbar → Manifest → Prüfsummen → Versionen → SQLite in temporärer Datenbank: integrity_check,
 * foreign_key_check, Definitionen, Anzahl Datensätze je Tabelle = Zeilen im JSON-Export.
 */
import { PLATFORM_SCHEMA_VERSION, buildAppModel, dropEmbeddedBlobs, forgeDatabaseInfo, integrityCheck, readEmbeddedBlobs,
  listBlobMeta, type ForgeDatabaseInfo, listRecordsForExport, listRevisions, migratePlatform } from '@forge/data-engine';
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

  const content = await checkContent(sqlite, opts, {
    blobs,
    knownMissing: manifest.missingBlobs ?? [],
    ndjsonLines: (appKey, tableKey) => {
      const nd = files[`export/apps/${appKey}/data/${tableKey}.ndjson`];
      return nd ? fromText(nd).split('\n').filter(Boolean).length : -1;
    },
  });
  errors.push(...content.errors);
  warnings.push(...content.warnings);
  if (errors.length || !content.apps) return { ok: false, errors, warnings, manifest };
  return { ok: true, errors, warnings, manifest, sqlite, blobs, summary: { createdAt: manifest.createdAt, workspaceName: manifest.workspaceName, apps: content.apps, sizeBytes: sqlite.byteLength } };
}

/** SQLite-Dateien beginnen mit „SQLite format 3\0“ (Kopf 100 Bytes). */
export function looksLikeSqlite(bytes: Uint8Array): boolean {
  const magic = 'SQLite format 3\u0000';
  if (bytes.byteLength < 100) return false;
  for (let i = 0; i < magic.length; i++) if (bytes[i] !== magic.charCodeAt(i)) return false;
  return true;
}

/**
 * Prüfung einer einzelnen SQLite-Datei (ADR-0064), z. B. aus „Als SQLite-Datei speichern“ oder aus einem
 * fremden Werkzeug zurück. Nur CUONG-OS-Datenbanken werden akzeptiert – fremde SQLite-Dateien werden NICHT migriert.
 * Eingebettete Dateien (Anhänge, Bilder, ADR-0065) werden geprüft und mit übergeben; fehlende als Hinweis gemeldet.
 */
export async function verifySqlite(bytes: Uint8Array, opts: VerifyOptions): Promise<BackupVerification> {
  if (!looksLikeSqlite(bytes)) return { ok: false, errors: ['Datei ist keine SQLite-Datenbank'], warnings: [] };
  if (bytes.byteLength > MAX_BACKUP_UNCOMPRESSED_BYTES) return { ok: false, errors: ['SQLite-Datei ist zu groß'], warnings: [] };
  const blobs: Record<string, Uint8Array> = {};
  const content = await checkContent(bytes, opts, { blobs, knownMissing: [], ndjsonLines: () => null, requireForge: true });
  if (content.errors.length || !content.apps || !content.info) return { ok: false, errors: content.errors, warnings: content.warnings };
  return {
    ok: true, errors: [], warnings: content.warnings, sqlite: content.cleaned ?? bytes, blobs,
    summary: { createdAt: content.info.createdAt, workspaceName: content.info.workspaceName, apps: content.apps, sizeBytes: bytes.byteLength },
  };
}

interface ContentCheck {
  blobs: Record<string, Uint8Array>;
  knownMissing: readonly string[];
  /** Zeilen im JSON-Export; -1 = Export fehlt, null = kein Export erwartet (reine SQLite-Datei). */
  ndjsonLines: (appKey: string, tableKey: string) => number | null;
  /**
   * Einzelne SQLite-Datei: vor jeder Migration prüfen, ob es überhaupt eine CUONG-OS-Datenbank ist, und eingebettete
   * Dateien (ADR-0065) nach Prüfsumme in `blobs` übernehmen; die Datenbank wird ohne die Einbettung zurückgegeben.
   */
  requireForge?: boolean;
}

type AppSummary = NonNullable<BackupVerification['summary']>['apps'];

/** Inhaltliche Prüfung in einer temporären Datenbank – der aktuelle Workspace bleibt unberührt. */
async function checkContent(sqlite: Uint8Array, opts: VerifyOptions, c: ContentCheck): Promise<{ errors: string[]; warnings: string[]; apps?: AppSummary; info?: ForgeDatabaseInfo; cleaned?: Uint8Array }> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const temp = await opts.openTempStorage();
  try {
    await temp.restore(sqlite);
    let info: ForgeDatabaseInfo | undefined;
    let cleaned: Uint8Array | undefined;
    if (c.requireForge) {
      const found = await temp.transaction(forgeDatabaseInfo, 'read');
      if (!found) return { errors: ['Keine CUONG-OS-Datenbank (Plattformtabellen fehlen) – fremde SQLite-Dateien werden nicht geöffnet'], warnings };
      info = found;
      const embedded = await temp.transaction(readEmbeddedBlobs, 'read');
      for (const b of embedded) {
        if (!/^[0-9a-f]{64}$/.test(b.sha256) || sha256Bytes(b.bytes) !== b.sha256) errors.push(`Eingebettete Datei beschädigt oder verändert: ${b.sha256.slice(0, 12)}…`);
        else c.blobs[b.sha256] = b.bytes;
      }
      if (errors.length) return { errors, warnings };
      if (embedded.length) {
        await temp.transaction(dropEmbeddedBlobs);
        cleaned = await temp.snapshot();
      }
    }
    const migrated = await migratePlatform(temp);
    if (!migrated.ok) return { errors: [migrated.error.message], warnings };
    if (migrated.value.from < migrated.value.to) warnings.push(`Datenbank wird beim Öffnen von Plattformschema ${migrated.value.from} auf ${migrated.value.to} aktualisiert`);
    const apps = await temp.transaction(async (tx) => {
      const registered = await listBlobMeta(tx);
      const absent = registered.filter((b) => !c.blobs[b.sha256] && !c.knownMissing.includes(b.sha256)).length;
      if (absent) warnings.push(c.requireForge
        ? `${absent} Dateien (Anhänge, Bilder) fehlten schon beim Speichern der SQLite-Datei`
        : `${absent} registrierte Dateien sind nicht im Backup enthalten (Backup ohne Dateien erstellt?)`);
      const ic = await integrityCheck(tx);
      if (ic.integrity.join() !== 'ok') errors.push(`SQLite-Integritätsprüfung: ${ic.integrity.slice(0, 3).join('; ')}`);
      if (ic.foreignKeys) errors.push(`${ic.foreignKeys} verwaiste Verweise (foreign_key_check)`);
      const out: AppSummary = [];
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
          const lines = c.ndjsonLines(rev.appKey, tm.table.key);
          if (lines === -1) warnings.push(`JSON-Export für „${tm.table.name}“ fehlt`);
          else if (lines !== null && lines !== n) errors.push(`„${tm.table.name}“: ${n} Datensätze in SQLite, aber ${lines} im JSON-Export`);
          tables.push({ name: tm.table.name, records: n });
        }
        out.push({ name: loaded.definition.app.name, tables });
      }
      return out;
    }, 'read');
    return { errors, warnings, apps, ...(info ? { info } : {}), ...(cleaned ? { cleaned } : {}) };
  } catch (e) {
    return { errors: [`SQLite-Datei nicht lesbar: ${(e as Error).message}`], warnings };
  } finally {
    await temp.close();
  }
}
