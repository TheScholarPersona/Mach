/**
 * Systemzustand (Stufe E4): Fakten aus Kern und Browser → bewertete Punkte mit Handlungsvorschlag.
 * Rein und deterministisch (Zeit wird übergeben) – getestet in test/health.test.ts.
 */
import type { IntegrityReport } from './service.ts';

export type HealthStatus = 'ok' | 'warn' | 'bad' | 'info';
export type HealthAction = 'backup' | 'persist' | 'reindex' | 'open_studio' | 'open_trash' | 'restore_hint' | 'gc' | null;

export interface HealthItem {
  id: string;
  title: string;
  status: HealthStatus;
  detail: string;
  action: HealthAction;
  /** Ziel der Handlung (z. B. App-ID für „Studio öffnen“). */
  target?: string;
}

/** Fakten, die nur der Browser kennt (von der Oberfläche übergeben). */
export interface BrowserFacts {
  /** Daten liegen im OPFS (sonst nur Arbeitsspeicher). */
  opfs: boolean;
  /** navigator.storage.persisted(); null = nicht verfügbar. */
  persisted: boolean | null;
  /** navigator.storage.estimate(); null = nicht verfügbar. */
  usage: number | null;
  quota: number | null;
  /** Fehlgeschlagene Selbsttests (Namen). */
  selfTestFailures: string[];
  /** Offline-Start (ADR-0098); fehlt → kein Punkt. */
  offline?: OfflineState;
  /** Betrieb über den Anwendungsserver (ADR-0113): Daten liegen dort; Fakten zum Browserspeicher entfallen. */
  server?: { autoBackup: { lastAt: string | null; error: string | null } };
}

/** Dateiname des Service Workers neben cuong-os.html (ADR-0098) – identisch mit tools/build/forge-single-file.ts (Test gleicht ab). */
export const OFFLINE_WORKER_FILE = 'cuong-os-sw.js';

/**
 * Offline-Start (ADR-0098): ready = Seite liegt als Kopie im Browser; pending = Worker angemeldet, Kopie folgt;
 * missing = cuong-os-sw.js nicht gefunden oder abgelehnt; unavailable = keine https://-Adresse bzw. kein localhost.
 */
export type OfflineState = 'ready' | 'pending' | 'missing' | 'unavailable';

/** Fakten aus dem Kern. */
export interface CoreFacts {
  integrity: IntegrityReport;
  platformVersion: number;
  platformLatest: number;
  journalEntries: number;
  dbBytes: number;
  lastBackupAt: string | null;
  snapshots: { count: number; latestAt: string | null };
  drafts: { appId: string; name: string }[];
  /** Tabellen mit Suchfeldern, aber ohne aktuellen Suchindex. */
  missingSearchIndexes: number;
  trash: { count: number; oldestAt: string | null };
  records: number;
  /** Schutz der Backups (Stufe F3). */
  backupProtection?: 'none' | 'passphrase' | 'key';
  /** Dateien (Stufe F1): fehlend/beschädigt trotz Verweis, aufräumbar, insgesamt. */
  files?: { missing: number; unused: number; unusedBytes: number; total: number };
  /** Synchronisation (ADR-0082/0083); fehlt oder enabled=false → kein Punkt. */
  sync?: SyncFacts;
}

/** Zustand der Synchronisation für den Systemzustand (ADR-0083). */
export interface SyncFacts {
  enabled: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
  /** Eigene Änderungen, die noch nicht hochgeladen sind. */
  outgoing: number;
  /** Fremde Änderungen, die noch nicht angewendet werden konnten. */
  pending: number;
  /** Offene Konflikte. */
  conflicts: number;
}

/** Ohne erfolgreichen Abgleich seit so langer Zeit warnt der Systemzustand (Server nicht erreichbar). */
export const SYNC_STALE_MS = 24 * 3_600_000;
/** … und ab dieser Dauer gilt es als ernst. */
export const SYNC_STALE_BAD_MS = 7 * 86_400_000;

const DAY = 86_400_000;
const mb = (b: number) => `${(b / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: b < 10 * 1024 * 1024 ? 1 : 0 })} MB`;
const days = (iso: string, now: number) => Math.floor((now - Date.parse(iso)) / DAY);

export function assessOffline(state: OfflineState): HealthItem {
  const title = 'Offline-Start';
  switch (state) {
    case 'ready':
      return { id: 'offline', title, status: 'ok', detail: 'CUONG OS startet auch ohne Netz. Die Seite liegt als Kopie im Browser und wird bei jedem Start mit Netz aktualisiert.', action: null };
    case 'pending':
      return { id: 'offline', title, status: 'info', detail: 'Offline-Start ist eingerichtet; die Kopie der Seite wird gerade angelegt. Nach dem nächsten Start mit Netz ist sie da.', action: null };
    case 'missing':
      return { id: 'offline', title, status: 'warn', detail: `Ohne Netz startet CUONG OS hier nicht: Die Datei ${OFFLINE_WORKER_FILE} liegt nicht neben cuong-os.html (oder der Browser hat sie abgelehnt). Datei aus dem Release in denselben Ordner legen und neu laden.`, action: null };
    case 'unavailable':
      return { id: 'offline', title, status: 'info', detail: 'Offline-Start braucht eine https://-Adresse (oder http://localhost). Unter dieser Adresse lädt CUONG OS die Seite immer aus dem Netz bzw. der Datei.', action: null };
  }
}

export function assessHealth(core: CoreFacts, browser: BrowserFacts, now: number): HealthItem[] {
  const items: HealthItem[] = [];
  const add = (i: HealthItem) => items.push(i);

  // Speicherung
  if (browser.server) add({ id: 'storage', title: 'Speicherung', status: 'ok', detail: 'Die Daten liegen zentral auf dem Anwendungsserver; dieser Browser speichert sie nicht.', action: null });
  else if (!browser.opfs) add({ id: 'storage', title: 'Speicherung', status: 'bad', detail: 'Daten liegen nur im Arbeitsspeicher und gehen beim Schließen verloren. Bitte CUONG OS über eine https://-Adresse oder http://localhost öffnen.', action: null });
  else if (browser.persisted === false) add({ id: 'storage', title: 'Speicherung', status: 'warn', detail: 'Daten liegen dauerhaft im Browser, aber der Browser darf sie bei Platzmangel löschen. Dauerhaften Speicher anfordern (auf iPhone/iPad: Zum Home-Bildschirm hinzufügen).', action: 'persist' });
  else add({ id: 'storage', title: 'Speicherung', status: 'ok', detail: browser.persisted ? 'Dauerhaft im Browser gespeichert und vor automatischem Löschen geschützt.' : 'Dauerhaft im Browser gespeichert.', action: null });

  // Offline-Start (ADR-0098)
  if (browser.offline) add(assessOffline(browser.offline));

  // Speicherplatz
  if (browser.usage !== null && browser.quota) {
    const share = browser.usage / browser.quota;
    add({ id: 'space', title: 'Speicherplatz', status: share > 0.9 ? 'bad' : share > 0.7 ? 'warn' : 'ok', detail: `${mb(browser.usage)} von ${mb(browser.quota)} belegt (${Math.round(share * 100)} %), davon Datenbank ${mb(core.dbBytes)}.`, action: share > 0.7 ? 'backup' : null });
  } else if (browser.server) add({ id: 'space', title: 'Speicherplatz', status: 'info', detail: `Datenbank ${mb(core.dbBytes)} auf dem Server.`, action: null });
  else add({ id: 'space', title: 'Speicherplatz', status: 'info', detail: `Datenbank ${mb(core.dbBytes)}. Freier Platz ist in diesem Browser nicht abfragbar.`, action: null });

  // Backup
  if (!core.lastBackupAt) add({ id: 'backup', title: 'Backup', status: core.records > 0 ? 'bad' : 'warn', detail: core.records > 0 ? `Noch kein Backup – ${core.records} Einträge existieren nur ${browser.server ? 'auf dem Server' : 'in diesem Browser'}.` : 'Noch kein Backup.', action: 'backup' });
  else {
    const d = days(core.lastBackupAt, now);
    add({ id: 'backup', title: 'Backup', status: d > 30 ? 'bad' : d > 7 ? 'warn' : 'ok', detail: d === 0 ? 'Letztes Backup heute.' : `Letztes Backup vor ${d} ${d === 1 ? 'Tag' : 'Tagen'}.`, action: d > 7 ? 'backup' : null });
  }

  if (browser.server) {
    const a = browser.server.autoBackup;
    const d = a.lastAt ? days(a.lastAt, now) : 0;
    add(
      a.error
        ? { id: 'server_backup', title: 'Tägliches Backup auf dem Server', status: 'bad', detail: `Fehlgeschlagen: ${a.error}`, action: null }
        : { id: 'server_backup', title: 'Tägliches Backup auf dem Server', status: a.lastAt ? 'ok' : 'info', detail: a.lastAt ? `Zuletzt ${d === 0 ? 'heute' : d === 1 ? 'vor 1 Tag' : `vor ${d} Tagen`}; ohne Änderungen entsteht kein neues.` : 'Noch keines – das erste entsteht kurz nach dem Start des Servers.', action: null },
    );
  }

  if (core.backupProtection && core.records > 0) {
    add(core.backupProtection === 'none'
      ? { id: 'backup_protection', title: 'Backup-Verschlüsselung', status: 'info', detail: 'Backups sind nicht verschlüsselt. Wer eine Backup-Datei findet (z. B. in iCloud Drive), kann sie lesen. Unter „Daten & Sicherung“ lässt sich ein Passwort oder Schlüssel einrichten.', action: 'restore_hint' }
      : { id: 'backup_protection', title: 'Backup-Verschlüsselung', status: 'ok', detail: core.backupProtection === 'key' ? 'Backups werden mit Ihrem Schlüssel verschlüsselt (age). Bewahren Sie den Schlüssel sicher auf – ohne ihn sind die Backups nicht lesbar.' : 'Backups werden mit einem Passwort verschlüsselt (age). Ohne das Passwort sind sie nicht lesbar.', action: null });
  }

  // Integrität
  const ic = core.integrity;
  const missing = ic.apps.reduce((n, a) => n + a.missingColumns.length, 0);
  const reqEmpty = ic.apps.reduce((n, a) => n + a.requiredEmpty.reduce((m, r) => m + r.count, 0), 0);
  if (!ic.ok) add({ id: 'integrity', title: 'Datenbank-Integrität', status: 'bad', detail: `Prüfung fehlgeschlagen: ${ic.sqlite.join(', ') !== 'ok' ? `SQLite meldet „${ic.sqlite.slice(0, 2).join('; ')}“. ` : ''}${ic.foreignKeyViolations ? `${ic.foreignKeyViolations} ungültige Verweise. ` : ''}${missing ? `${missing} fehlende Spalten. ` : ''}Bitte ein Backup erstellen und über „Daten & Sicherung“ einen Schnappschuss oder ein älteres Backup prüfen.`, action: 'restore_hint' });
  else add({ id: 'integrity', title: 'Datenbank-Integrität', status: reqEmpty ? 'warn' : 'ok', detail: reqEmpty ? `In Ordnung. Hinweis: ${reqEmpty} leere Pflichtfelder in bestehenden Einträgen (z. B. nach nachträglich gesetzter Pflicht).` : 'SQLite-Prüfung, Verweise und Spalten in Ordnung.', action: null });

  // Plattform
  add(core.platformVersion === core.platformLatest
    ? { id: 'platform', title: 'Plattform-Schema', status: 'ok', detail: `Version ${core.platformVersion} (aktuell), ${core.journalEntries.toLocaleString('de-DE')} ${core.journalEntries === 1 ? 'Journal-Eintrag' : 'Journal-Einträge'}.`, action: null }
    : { id: 'platform', title: 'Plattform-Schema', status: 'bad', detail: `Version ${core.platformVersion}, erwartet ${core.platformLatest}. Bitte Seite neu laden.`, action: null });

  // Suchindex
  add(core.missingSearchIndexes
    ? { id: 'search', title: 'Suchindex', status: 'warn', detail: `${core.missingSearchIndexes} ${core.missingSearchIndexes === 1 ? 'Tabelle hat' : 'Tabellen haben'} keinen aktuellen Suchindex – die Suche ist dort langsamer. Neu aufbauen?`, action: 'reindex' }
    : { id: 'search', title: 'Suchindex', status: 'ok', detail: 'Alle Tabellen sind durchsuchbar.', action: null });

  // Dateien (Stufe F1)
  if (core.files && (core.files.total || core.files.missing)) {
    const f = core.files;
    if (f.missing) add({ id: 'files', title: 'Dateien', status: 'bad', detail: `${f.missing} ${f.missing === 1 ? 'Datei fehlt' : 'Dateien fehlen'} im Speicher, obwohl Einträge darauf verweisen. Aus einem Backup wiederherstellen.`, action: 'restore_hint' });
    else if (f.unused) add({ id: 'files', title: 'Dateien', status: 'info', detail: `${f.total} Dateien gespeichert, davon ${f.unused} ungenutzt (${mb(f.unusedBytes)}) – können aufgeräumt werden.`, action: 'gc' });
    else add({ id: 'files', title: 'Dateien', status: 'ok', detail: `${f.total} Dateien gespeichert, alle vorhanden und unversehrt.`, action: null });
  }

  // Synchronisation (ADR-0083)
  if (core.sync?.enabled) add(assessSync(core.sync, now));

  // Schnappschüsse
  add({ id: 'snapshots', title: 'Schnappschüsse', status: 'info', detail: core.snapshots.count ? `${core.snapshots.count} vorhanden, zuletzt vor ${days(core.snapshots.latestAt!, now)} Tagen (werden vor Veröffentlichungen und Plattform-Updates angelegt).` : 'Noch keine – sie entstehen automatisch vor Veröffentlichungen und Plattform-Updates.', action: null });

  // Entwürfe
  for (const d of core.drafts) add({ id: `draft:${d.appId}`, title: 'Unveröffentlichter Entwurf', status: 'info', detail: `„${d.name}“ hat Änderungen im Studio, die noch nicht veröffentlicht sind.`, action: 'open_studio', target: d.appId });

  // Papierkorb
  if (core.trash.count) {
    const old = core.trash.oldestAt ? days(core.trash.oldestAt, now) : 0;
    add({ id: 'trash', title: 'Papierkorb', status: 'info', detail: `${core.trash.count} ${core.trash.count === 1 ? 'Eintrag' : 'Einträge'} im Papierkorb${old > 30 ? `, ältester seit ${old} Tagen` : ''}.`, action: null });
  }

  // Selbsttest
  if (browser.selfTestFailures.length) add({ id: 'selftest', title: 'Selbsttest beim Start', status: 'bad', detail: `Fehlgeschlagen: ${browser.selfTestFailures.join(', ')}.`, action: null });

  return items;
}

const since = (ms: number) => {
  const h = Math.floor(ms / 3_600_000);
  if (h < 1) return 'weniger als einer Stunde';
  if (h < 48) return `${h} ${h === 1 ? 'Stunde' : 'Stunden'}`;
  return `${Math.floor(ms / DAY)} Tagen`;
};

/** Ein Punkt „Synchronisation“: schlechtester Teilbefund bestimmt die Stufe, alle Befunde stehen im Text. */
export function assessSync(s: SyncFacts, now: number): HealthItem {
  const parts: string[] = [];
  let status: HealthStatus = 'ok';
  const worse = (x: 'warn' | 'bad') => {
    if (x === 'bad' || status === 'ok') status = x;
  };
  const age = s.lastSyncAt ? now - Date.parse(s.lastSyncAt) : null;
  if (age === null) {
    worse('warn');
    parts.push(s.lastError ? `Noch kein erfolgreicher Abgleich. Letzter Fehler: ${s.lastError}` : 'Noch kein erfolgreicher Abgleich.');
  } else if (age > SYNC_STALE_MS) {
    worse(age > SYNC_STALE_BAD_MS ? 'bad' : 'warn');
    parts.push(`Letzter erfolgreicher Abgleich vor ${since(age)}${s.lastError ? ` – Server nicht erreichbar oder Fehler: ${s.lastError}` : ''}.`);
  } else if (s.lastError) {
    worse('warn');
    parts.push(`Letzter Versuch fehlgeschlagen: ${s.lastError}`);
  } else parts.push(`Letzter Abgleich vor ${since(age)}.`);
  if (s.outgoing && status !== 'ok') parts.push(`${s.outgoing} ${s.outgoing === 1 ? 'eigene Änderung wartet' : 'eigene Änderungen warten'} auf das Hochladen.`);
  if (s.pending) {
    worse('warn');
    parts.push(`${s.pending} ${s.pending === 1 ? 'Änderung' : 'Änderungen'} von anderen Geräten ${s.pending === 1 ? 'kann' : 'können'} noch nicht angewendet werden (z. B. weil eine App-Version fehlt).`);
  }
  if (s.conflicts) {
    worse('warn');
    parts.push(`${s.conflicts} ${s.conflicts === 1 ? 'offener Konflikt' : 'offene Konflikte'} – bitte unter „Daten & Sicherung → Synchronisation“ ansehen.`);
  }
  return { id: 'sync', title: 'Synchronisation', status, detail: parts.join(' '), action: status === 'ok' ? null : 'restore_hint' };
}

/** Gesamturteil: schlechtester Einzelstatus (info zählt nicht). */
export function overallHealth(items: readonly HealthItem[]): Exclude<HealthStatus, 'info'> {
  return items.some((i) => i.status === 'bad') ? 'bad' : items.some((i) => i.status === 'warn') ? 'warn' : 'ok';
}
