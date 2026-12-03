/**
 * Backup-Format `forge.backup` v1 (docs/architecture/09 §3, ADR-0017). ZIP-Container:
 *   manifest.json · workspace.sqlite · blobs/<sha256> (Dateien, ab Stufe F1) · export/workspace.json · export/apps/<appKey>/definition.json
 *   export/apps/<appKey>/revisions/<n>.json · export/apps/<appKey>/data/<tableKey>.ndjson · README.txt
 * SQLite und JSON sind absichtlich redundant: Fällt ein Format aus, bleibt das andere.
 * Lesefähigkeit für alle früheren Formatversionen bleibt erhalten (Projektregel 8).
 */
export const BACKUP_FORMAT = 'forge.backup';
export const BACKUP_FORMAT_VERSION = 1;
export const BACKUP_EXTENSION = '.forgebackup';
/** Schutz vor „ZIP-Bomben“ beim Prüfen fremder Dateien (Sicherheitskonzept T4). */
export const MAX_BACKUP_UNCOMPRESSED_BYTES = 2 * 1024 * 1024 * 1024;

export interface BackupManifest {
  /** Registrierte Dateien, die beim Erstellen im Blob-Store fehlten (Stufe F1). */
  missingBlobs?: string[];
  format: typeof BACKUP_FORMAT;
  formatVersion: number;
  createdAt: string;
  forgeVersion: string;
  platformSchemaVersion: number;
  workspaceId: string;
  workspaceName: string;
  deviceId: string;
  journalHighWatermark: string | null;
  encryption: null;
  apps: { id: string; key: string; name: string; activeRevision: number; tables: { id: string; key: string; name: string; records: number }[] }[];
  /** SHA-256 und Größe jeder Datei außer manifest.json. */
  files: Record<string, { sha256: string; size: number }>;
}

export const README_TEXT = `CUONG-OS-Backup (Format forge.backup, Version 1)
================================================

Dieses ZIP-Archiv enthält einen vollständigen CUONG-OS-Workspace in zwei unabhängigen, offenen Formaten:

1. workspace.sqlite
   Eine normale SQLite-Datenbank (https://sqlite.org). Öffnen z. B. mit „DB Browser for SQLite“,
   Datasette, Python (sqlite3) oder der sqlite3-Kommandozeile. Für jede Tabelle gibt es eine lesbare
   View „v_<app>__<tabelle>“ mit Spaltennamen, exakten Dezimalwerten und Auswahlbezeichnungen.

2. export/
   JSON- und NDJSON-Dateien (eine Zeile pro Datensatz). Geldbeträge und Dezimalzahlen stehen als Text
   mit fester Nachkommastellenzahl darin (z. B. "1234.50"), damit nichts durch Gleitkommarundung verloren geht.
   Die Felddefinitionen (Typen, Bezeichnungen, Auswahloptionen) stehen in definition.json.

manifest.json enthält SHA-256-Prüfsummen aller Dateien. Prüfen z. B. mit „sha256sum <datei>“.

Wiederherstellen: In CUONG OS unter „Daten“ → „Backup wiederherstellen“.
`;
