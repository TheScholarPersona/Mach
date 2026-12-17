/**
 * Ordner verbinden (ADR-0072): reine Planung des Abgleichs zwischen einem Ordner mit .md-Dateien und den Einträgen einer Tabelle.
 * Grundlage ist der Stand des letzten Abgleichs je Datei (Pfad, Eintrag, Prüfsumme, Version). Kein Speicher- oder Dateizugriff.
 */

/** Eine verbundene Datei beim letzten Abgleich. */
export interface FolderSyncEntry {
  path: string;
  recordId: string;
  /** SHA-256 des Dateiinhalts beim letzten Abgleich. */
  hash: string;
  /** Version des Eintrags beim letzten Abgleich. */
  version: number;
}

/** Stand eines verbundenen Ordners; liegt auf dem Gerät (der Ordner ist gerätegebunden), nicht in der Datenbank. */
export interface FolderSyncState {
  tableId: string;
  entries: FolderSyncEntry[];
  at?: string;
}

export type FolderConflictReason = 'both_changed' | 'first_link' | 'file_changed_record_removed' | 'file_removed_record_changed';

export type FolderAction =
  /** Datei → Eintrag (neu oder ändern); ohne recordId entsteht ein neuer Eintrag. */
  | { kind: 'import'; path: string; recordId?: string }
  /** Eintrag → Datei; ohne path bekommt der Eintrag eine neue Datei. */
  | { kind: 'export'; recordId: string; path?: string }
  /** Datei gelöscht, Eintrag unverändert → Eintrag in den Papierkorb. */
  | { kind: 'remove_record'; recordId: string; path: string }
  /** Eintrag gelöscht, Datei unverändert → Datei löschen (der Inhalt liegt im Papierkorb). */
  | { kind: 'remove_file'; path: string; recordId: string }
  /** Beide weg – nur den Stand vergessen. */
  | { kind: 'forget'; path: string; recordId: string }
  /** Unverändert – Stand bleibt. */
  | { kind: 'keep'; path: string; recordId: string }
  | { kind: 'conflict'; path: string; recordId: string; reason: FolderConflictReason };

export type FolderSide = 'folder' | 'app';

export interface FolderPlanOptions {
  /** Neue Dateien, die zu einem noch nicht verbundenen Eintrag passen (forge_id oder eindeutiger Titel): Pfad → Eintrag. */
  matchNew?: Readonly<Record<string, string>>;
  /** Erstes Verbinden von Datei und Eintrag: welche Seite gilt? Ohne Angabe: Konflikt, außer der Inhalt ist gleich. */
  prefer?: FolderSide;
  /** Dateien, deren Inhalt der Fassung des Eintrags entspricht (nur verbinden, nichts übertragen). */
  same?: ReadonlySet<string>;
  /** Entscheidungen für Konflikte: Pfad → Seite. */
  resolve?: Readonly<Record<string, FolderSide>>;
}

const resolved = (c: { path: string; recordId: string; reason: FolderConflictReason }, side: FolderSide): FolderAction => {
  switch (c.reason) {
    case 'both_changed':
    case 'first_link':
      return side === 'folder' ? { kind: 'import', path: c.path, recordId: c.recordId } : { kind: 'export', recordId: c.recordId, path: c.path };
    case 'file_changed_record_removed':
      return side === 'folder' ? { kind: 'import', path: c.path } : { kind: 'remove_file', path: c.path, recordId: c.recordId };
    case 'file_removed_record_changed':
      return side === 'folder' ? { kind: 'remove_record', recordId: c.recordId, path: c.path } : { kind: 'export', recordId: c.recordId };
  }
};

/**
 * Abgleich planen. `files`: alle .md-Dateien im Ordner mit Prüfsumme; `records`: alle lebenden Einträge mit Version.
 * Regeln: nur eine Seite geändert → diese gilt; beide geändert → Konflikt (nichts wird überschrieben, bis entschieden ist);
 * auf einer Seite gelöscht und auf der anderen unverändert → auch dort löschen (Einträge kommen in den Papierkorb).
 */
export function planFolderSync(files: readonly { path: string; hash: string }[], records: readonly { id: string; version: number }[], state: FolderSyncState | null, opts: FolderPlanOptions = {}): FolderAction[] {
  const out: FolderAction[] = [];
  const fileBy = new Map(files.map((f) => [f.path, f]));
  const recBy = new Map(records.map((r) => [r.id, r]));
  const mappedPaths = new Set<string>();
  const mappedRecords = new Set<string>();
  const conflict = (path: string, recordId: string, reason: FolderConflictReason) => {
    const side = opts.resolve?.[path];
    out.push(side ? resolved({ path, recordId, reason }, side) : { kind: 'conflict', path, recordId, reason });
  };
  for (const e of state?.entries ?? []) {
    // Doppelte Einträge im Stand (sollte nicht vorkommen) zählen einmal
    if (mappedPaths.has(e.path) || mappedRecords.has(e.recordId)) continue;
    mappedPaths.add(e.path);
    mappedRecords.add(e.recordId);
    const f = fileBy.get(e.path);
    const r = recBy.get(e.recordId);
    const fc = !!f && f.hash !== e.hash;
    const rc = !!r && r.version !== e.version;
    if (f && r) {
      if (fc && rc) conflict(e.path, e.recordId, 'both_changed');
      else if (fc) out.push({ kind: 'import', path: e.path, recordId: e.recordId });
      else if (rc) out.push({ kind: 'export', recordId: e.recordId, path: e.path });
      else out.push({ kind: 'keep', path: e.path, recordId: e.recordId });
    } else if (r) {
      if (rc) conflict(e.path, e.recordId, 'file_removed_record_changed');
      else out.push({ kind: 'remove_record', recordId: e.recordId, path: e.path });
    } else if (f) {
      if (fc) conflict(e.path, e.recordId, 'file_changed_record_removed');
      else out.push({ kind: 'remove_file', path: e.path, recordId: e.recordId });
    } else out.push({ kind: 'forget', path: e.path, recordId: e.recordId });
  }
  // Neue Dateien: passen sie zu einem noch nicht verbundenen Eintrag, ist das ein erstes Verbinden
  for (const f of files) {
    if (mappedPaths.has(f.path)) continue;
    const match = opts.matchNew?.[f.path];
    if (match && recBy.has(match) && !mappedRecords.has(match)) {
      mappedRecords.add(match);
      if (opts.same?.has(f.path)) out.push({ kind: 'keep', path: f.path, recordId: match });
      else if (opts.prefer && !opts.resolve?.[f.path]) out.push(resolved({ path: f.path, recordId: match, reason: 'first_link' }, opts.prefer));
      else conflict(f.path, match, 'first_link');
    } else out.push({ kind: 'import', path: f.path });
  }
  // Neue Einträge bekommen eine Datei
  for (const r of records) if (!mappedRecords.has(r.id)) out.push({ kind: 'export', recordId: r.id });
  return out;
}
