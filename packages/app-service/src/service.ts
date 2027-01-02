/**
 * ForgeService – die Anwendungsschicht (docs/architecture/05 §3.2). Einzige Schnittstelle der UI zum Kern.
 * - Commands: fachliche Prüfung (Pflicht, Regeln, Standardwerte), Idempotenz über clientOpId, Ereignisse nach Commit.
 * - Rollen: Strukturänderungen nur für `designer` – im Dienst erzwungen, nicht nur in der UI ausgeblendet.
 * - Studio: Entwürfe speichern, Plan ansehen, veröffentlichen (über den Migrationsplaner).
 * - Rückgängig über das Journal (dauerhaft, mit Konfliktprüfung).
 */
import { err, forgeError, isUuidV7, newId, ok, sha256HexBytes, unwrap, type ForgeError, type Result } from '@forge/foundation';
import { cleanFileName, decodeFileRef, encodeFileRef, fieldType, IMAGE_MIME, isSha256, MAX_FILE_BYTES, type CanonicalValue, type FieldSpec } from '@forge/field-types';
import { automationProblems, buildTemplate, instantiateTemplate, loadDefinition, parseTemplate, resolveRelativeDates, validateDefinition, type AppDefinition, type AppTemplate, type FieldDef, type Filter, type TableDef, type JsonCell, type TemplateRecord, type ValidationReport, type WidgetDef, type AutomationDef, type HandoverDef } from '@forge/definition';
import type { BlobPort, HttpPort, SnapshotInfo, SnapshotPort, SqlTx, StoragePort } from '@forge/ports';
import { extractCitations, extractWikiLinks, normalizeTitle, renameWikiLinks, viewQuery } from '@forge/view-model';
import { compareEntries, duplicateKeys, formatApa, isCiteKey, parseBibliography, runsMarkdown, runsText, shortCite, suggestCiteKey, toBibtex, toRis, type Run, type SourceKind } from './bibliography.ts';
import { entryFromValues, isLiteratureApp, literatureLayout, rowFromEntry } from './literature.ts';
import { icmContractFiles, icmProblems, icmSlug, isIcmApp, type IcmFile, type IcmStage } from './icm.ts';
import { planFolderSync, type FolderAction, type FolderConflictReason, type FolderSide, type FolderSyncEntry, type FolderSyncState } from './folder-sync.ts';
import { ATTACHMENT_DIR, documentFileName, documentLayout, mimeFromName, noteLayout, parseDocument, safePathPart, titleFromFileName, toDocument, type DocumentLayout, type NoteLayout } from './markdown-document.ts';
import { buildHandover, handoverLimit, handoverTables, type HandoverResult, type HandoverSpec, type HandoverTableData } from './handover.ts';
import { parseHandoverReply, type ReplyAction, type ReplyChange } from './handover-reply.ts';
import { buildMindGraph, type MindGraph, type MindQuery } from './mind.ts';
import { parseStudio3Schemas, studio3Data, studio3Template, type ConversionReport } from './studio3.ts';
import { findCandidates, genericTemplate, parseStructure } from './html-structure.ts';
import { analyzeHtml, htmlAppName, htmlText, looksLikeHtml, MAX_HTML_BYTES, MAX_HTML_STATE_BYTES, parseStateDiff, type HtmlAnalysis } from './html-apps.ts';
import { bundleHtml, type BundleFile } from './html-bundle.ts';
import { displayValue, toMarkdown, type MarkdownLayout } from './markdown-export.ts';
import { ASSISTANT_MAX_SOURCES, assistantQuestionProblem, assistantTerms, buildAssistantPrompt, clipSource, parseCitedAnswer, rankHits, type AnswerPart, type AssistantSource } from './assistant.ts';
import { csvText, csvToRows, MAX_CSV_BYTES, parseCsv } from './csv-import.ts';
import { chatRequestBody, chatUrl, LOCAL_AI_DEFAULT, LOCAL_AI_TIMEOUT_MS, modelsUrl, normalizeAiUrl, parseChatResponse, parseModels, serverErrorMessage, type LocalAiAnswer, type LocalAiSettings } from './local-ai.ts';
import { appleAppDefinition, appleContactsDefinition, appleFieldsProblem, APPLE_DEFAULT_URL, APPLE_KIND_DATIVE, APPLE_KINDS, APPLE_LIST_LABEL, APPLE_MAX_LINKS, parseAppleLists, readAppleSettings, suggestAppleFields, type AppleDirection, type AppleFields, type AppleKind, type AppleLink, type AppleLists, type AppleReport, type AppleSettings } from './apple-sync.ts';
import { runAppleSync } from './apple-client.ts';
import { DEFAULT_NETWORK_ALLOW, isAllowed, listPaths, MAX_RESPONSE_BYTES, normalizeOrigin, parseConnection, responseRows, samplePaths, type Connection } from './connections.ts';
import { affirmationsView, affirmationTables, cardText, dayCardOf, pickDayCard, randomIndex, withAffirmations, DAY_CARD, type AffirmationCard, type AffirmationsView, type CardDraw } from './affirmations.ts';
import { dayHistory, dayEntryOf, dayTable, withDayPlan, DAY_RESULTS, type DayEntry, type DayInput } from './day-plan.ts';
import { crmPerson, crmReminders } from './crm-reminders.ts';
import { catchUpFrom, EVENT_GRACE_MS, eventIsDue, heldBack, momentOf, OVERVIEW_SPAN_MS, toMessages, type DayOverview, type NotifyMessage, type NotifySettings, type NotifyTarget, type Occasion } from './notifications.ts';
import { lifeOsOverview, type Cadence, type HabitFrequency, type LifeOsInput, type LifeOsOverview } from './lifeos.ts';
import { addDays, APPROVAL_LIMIT, AUTOMATION_ORIGINS, conditionMatches, PREVIEW_SAMPLE, PREVIEW_SHOW, dateReachedWhere, enabledAutomations, isDue, local, NOTICE_LOG_SIZE, resolveAssignments, RUN_LOG_SIZE, SCHEDULE_BATCH, shouldFire, valuesBefore, type AutomationApproval, type AutomationNotice, type AutomationRun } from './automation-engine.ts';
import { buildDataFile, DATA_FORMAT, DATA_FORMAT_VERSION, parseImport, planTableImport, resolveImportTable, type ImportOptions, type TablePlan } from './data-exchange.ts';
import { agentName, buildOpenApi, cleanAppSummary, KEEP_DECIDED, MAX_APP_PROPOSAL_CHARS, MAX_PENDING, type AgentProposal, type ApiGrantMode } from './agent-api.ts';
import { BRIDGE_MAX_LIMIT, bridgeFields, findBridgeField, fromBridgeValue, fromBridgeValues, parseBridgeCall, toBridgeRecord, type BridgeCall, type BridgeRecord } from './html-bridge.ts';
import {
  addHtmlVersion,
  applyHtmlState,
  deleteHtmlApp as deleteHtmlAppRow,
  htmlStateBytes,
  htmlVersions,
  insertHtmlApp,
  listHtmlApps,
  loadHtmlContent,
  loadHtmlState,
  renameHtmlApp as renameHtmlAppRow,
  setHtmlAppArchived,
  isHtmlAppArchived,
  htmlGrants,
  setHtmlGrants,
  htmlEmbed,
  setHtmlEmbed,
  type HtmlGrant,
  type HtmlEmbed,
  deleteApp as deleteAppTx,
  type DeletedApp,
  type HtmlAppSummary,
  type HtmlVersionInfo,
} from '@forge/data-engine';
import { buildRecordHistory, buildTimeline, type RecordHistory, type TimelineItem, type TimelineQuery } from './timeline.ts';
import {
  applyMigration, relationUsage, readAppReferences, changeAppReference, type ReferencePoint,
  buildAppModel,
  computeWidget,
  fieldHistory,
  type FieldVersion,
  deleteBlobMeta,
  listBlobMeta,
  writeEmbeddedBlobs,
  referencedBlobs,
  registerBlob,
  unusedBlobs,
  missingSearchIndexes,
  platformVersion,
  PLATFORM_SCHEMA_VERSION,
  rebuildSearchIndexes,
  recordAndTrashStats,
  deleteTemplate,
  insertTemplate,
  listRecordsForExport,
  listTemplates,
  loadTemplatePayload,
  type StoredTemplate,
  lastChangeAt,
  recentRecords,
  tableStats,
  type RecentRecord,
  type TableStat,
  searchApp,
  syncSearchIndexes,
  type SearchHit,
  applyDashboardFilters,
  localToday,
  type DashboardSelections,
  ForgeFailure,
  computeFormulas,
  createApp,
  createRecord,
  deleteDraft,
  deleteDraftTx,
  deleteRecord,
  findIncoming,
  recordLabels,
  recordOptions,
  fail,
  getRecord,
  getWorkspaceSettings,
  inWriteTransaction,
  integrityCheck,
  isUndone,
  journalAfterTx,
  journalByClientOpId,
  journalCount,
  journalOfTx,
  listApps,
  loadActiveApp,
  loadDraft,
  migratePlatform,
  openWorkspace,
  planMigration,
  purgeRecord,
  recentTransactions,
  newTxId,
  requireTable,
  restoreRecord,
  runQuery,
  saveDraft,
  schemaReport,
  updateRecord,
  updateWorkspaceSettings,
  writeJournal,
  type AppModel,
  type WidgetData,
  type WidgetOptions,
  type MigrationPlan,
  type QueryResult,
  type QuerySpec,
  type RecordData,
  type StoredJournalEntry,
  type SchemaReport,
  type TableModel,
  type Workspace,
  type WriteContext,
} from '@forge/data-engine';
import { unzip, zip, createBackup, decryptBackup, encryptBackup, ENCRYPTED_BACKUP_EXTENSION, generateBackupKey, isRecipient, passphraseProblems, recipientOf, requiredSecret, sha256Bytes, toCsv, looksLikeSqlite, verifyBackup, verifySqlite, type BackupSecret, type BackupVerification, type CreatedBackup } from '@forge/vault';
import { EventBus, eventsFromJournal } from './events.ts';
import { normalizeSyncUrl, readStoredSync, runSync, SPACE_PATTERN, type StoredSync, type SyncReport } from './sync-client.ts';
import { detachCopy, dropExternalLink, linkedRecords, listSyncConflicts, resolveSyncConflict as resolveConflictRow, resetOutgoing, syncCounts, type SyncConflict, type SyncCounts } from '@forge/data-engine';
import { inlineEditProblem } from './cell-edit.ts';
import { DUE_DAYS_DEFAULT, DUE_DAYS_MAX, dayOf, shiftDay, doneValue, doneValues, dueBucket, dueSourceProblem, dueUpperBound, favoriteKey, isDateField, isDone, normalizeFavorite, readNexusSettings, suggestDueSource, toggleFavoriteIn, type DueBucket, type DueSource, type NexusFavorite, type NexusSettings } from './nexus-personal.ts';
import { taskBucket, taskDateValue, TASKS_LIMIT, TASKS_PER_SOURCE, type TaskBucket } from './tasks.ts';
import { CALENDAR_LIMIT, CALENDAR_PER_SOURCE, calendarFromDue, calendarRangeProblem, calendarSourceProblem, dayBound, eventEnd, readCalendarSources, type CalendarSource } from './calendar.ts';
import { DOC_KINDS, DOCS_LIMIT, DOCS_PER_TABLE, docKind, docMatches, documentQueryProblem, type DocKind, type DocumentQuery } from './documents.ts';
import { SHAREPOINT_SCRIPT, sharePointReadme, sharePointRows, sharePointSchema, type SpSchema } from './sharepoint-export.ts';
import { sameRef, goalDoneValues, goalSourceProblem, GOALS_PER_SOURCE, looksLikeGoals, progressPercent, quarterOf, readGoalSources, suggestGoalSource, type GoalSource, FOCUS_MAX, isDay, planDays, planRangeProblem, readPlanning, rescheduleValue, withFocus, blockPatch, blockProblem, readBlocks, BLOCKS_PER_DAY, type PlanBlock, type PlanningSettings, type PlanRef } from './planning.ts';
import { groupField, skylineDay, SKYLINE_DAYS, type SkylineDay, type SkylineTaskInput } from './skyline.ts';
import { linkCandidates, linkPointsTo, linkPrefixes, type LinkTable } from './wiki-links.ts';
import { assessHealth, overallHealth, type BrowserFacts, type HealthItem, type SyncFacts } from './health.ts';
import type { Command, CommandResult, DomainEvent, EventFilter, FieldIssue, FieldValues, Role, Session } from './types.ts';

export interface ServiceOptions {
  forgeVersion: string;
  /** Leere Datenbank für Backup-Prüfungen (z. B. im Arbeitsspeicher). */
  openTempStorage: () => Promise<StoragePort>;
  /** Ablage der Schnappschüsse vor Strukturmigrationen (Schuld D11). Ohne Ablage wird nichts aufbewahrt. */
  snapshots?: SnapshotPort;
  /** Blob-Store für Datei- und Bildfelder (Stufe F1). Ohne Store sind Uploads nicht möglich. */
  blobs?: BlobPort;
  /** HTTP für REST-Verbindungen (Stufe R1). Ohne Port gibt es keine Verbindungen. */
  http?: HttpPort;
}

export interface AppSummary {
  id: string;
  key: string;
  name: string;
  revision: number;
  hasDraft: boolean;
}

export interface SyncSettingsView {
  url: string;
  space: string;
  enabled: boolean;
  runsAutomations: boolean;
  hasToken: boolean;
  deviceId: string;
  cursor: number;
  lastSyncAt?: string;
  lastError?: string;
  counts: SyncCounts;
}

/** Abgleich mit Apple (ADR-0106): Einstellungen ohne den Schlüssel selbst. */
export interface AppleSettingsView extends Omit<AppleSettings, 'token'> {
  hasToken: boolean;
}

export interface SyncConflictView extends SyncConflict {
  appName: string | null;
  tableName: string | null;
  fieldLabel: string | null;
}

export interface IntegrityReport {
  ok: boolean;
  sqlite: string[];
  foreignKeyViolations: number;
  apps: SchemaReport[];
}

const denied = (role: Role): ForgeError => forgeError('auth.role', role === 'user' ? 'Im Runtime-Modus sind Strukturänderungen nicht erlaubt' : 'Nicht erlaubt');

export class ForgeService {
  private readonly models = new Map<string, AppModel>();
  private readonly bus = new EventBus();
  private autoQueue: Promise<void> = Promise.resolve();

  constructor(
    private ws: Workspace,
    private readonly opts: ServiceOptions,
  ) {}

  get workspace(): Workspace {
    return this.ws;
  }

  /** Sicht des Dienstes für eine Verbindung (Rolle, Akteur, Herkunft). */
  session(session: Session): SessionService {
    return new SessionService(this, session);
  }

  subscribe(filter: EventFilter, cb: (e: DomainEvent) => void): () => void {
    return this.bus.subscribe(filter, cb);
  }

  // ---------- intern, von SessionService genutzt ----------

  /** @internal */
  async model(appId: string): Promise<AppModel> {
    const cached = this.models.get(appId);
    if (cached) return cached;
    const m = await loadActiveApp(this.ws, appId);
    if (!m.ok) throw new Error(m.error.message);
    // Suchindex herstellen (ADR-0025): bestehende Arbeitsbereiche und Wiederherstellungen erhalten ihn beim ersten Laden.
    // Abgeleitete Daten – kein Journal-Eintrag, keine fachliche Änderung.
    await this.ws.storage.transaction((tx) => syncSearchIndexes(tx, m.value), 'write');
    this.models.set(appId, m.value);
    return m.value;
  }

  /** @internal */
  invalidate(appId?: string): void {
    if (appId) this.models.delete(appId);
    else this.models.clear();
  }

  /** @internal */
  async emitTx(txId: string, origin: Session['origin']): Promise<void> {
    const entries = await this.ws.storage.transaction((tx) => journalOfTx(tx, txId), 'read');
    this.bus.publish(eventsFromJournal(entries, origin));
    // Automationen (ADR-0051): nur auf Änderungen von Menschen und Integrationen, nie auf eigene – keine Schleifen.
    // Läuft nach dem Commit in einer eigenen Warteschlange; der Aufrufer wartet nicht darauf.
    if (AUTOMATION_ORIGINS.has(origin) && entries.some((e) => e.kind === 'record.insert' || e.kind === 'record.update')) {
      const engine = this.session({ actor: 'automation:engine', role: 'user', origin: 'automation' });
      this.autoQueue = this.autoQueue.then(() => engine.handleAutomationTx(entries)).catch(() => {});
    }
  }

  private syncing: Promise<Result<SyncReport>> | null = null;

  /** @internal Höchstens ein Sync-Durchgang zugleich; ein zweiter Aufruf erhält den laufenden. */
  exclusiveSync(fn: () => Promise<Result<SyncReport>>): Promise<Result<SyncReport>> {
    if (this.syncing) return this.syncing;
    const run = fn().finally(() => {
      this.syncing = null;
    });
    this.syncing = run;
    return run;
  }

  private appleRun: Promise<Result<AppleReport>> | null = null;

  /** @internal Höchstens ein Abgleich mit Apple zugleich; ein zweiter Aufruf erhält den laufenden. */
  exclusiveApple(fn: () => Promise<Result<AppleReport>>): Promise<Result<AppleReport>> {
    this.appleRun ??= fn().finally(() => {
      this.appleRun = null;
    });
    return this.appleRun;
  }

  /** @internal Wartet auf die Warteschlange der Automationen. */
  automationsIdle(): Promise<void> {
    return this.autoQueue;
  }

  /** @internal */
  emit(events: DomainEvent[]): void {
    this.bus.publish(events);
  }

  /** @internal */
  get options(): ServiceOptions {
    return this.opts;
  }

  /** @internal Ersetzt den Workspace (nach Wiederherstellung). */
  async reopen(storage: StoragePort): Promise<void> {
    // Uhr und Zufallsquelle beibehalten (ADR-0083: sonst springt die HLC nach dem Zurückspielen auf eine andere Zeitquelle)
    const reopened = await openWorkspace(storage, { keepDeviceId: this.ws.deviceId, clock: this.ws.clock, random: this.ws.random });
    if (!reopened.ok) throw new Error(reopened.error.message);
    this.ws = reopened.value;
    this.invalidate();
  }
}

/** Höchstzahl der .md-Dateien in einem verbundenen Ordner (ADR-0072). */
export const FOLDER_SYNC_LIMIT = 5000;

/** Eingabe des Ordner-Abgleichs (ADR-0072). */
export interface FolderSyncInput {
  /** .md-Dateien des Ordners (Pfade relativ zum Ordner, mit „/“). */
  files: { path: string; bytes: Uint8Array }[];
  /** Alle übrigen Dateien des Ordners (nur Pfade) – für Anhänge und um Namenskonflikte zu vermeiden. */
  paths?: string[];
  /** Inhalt der Anhänge, die die Planung unter `needAssets` angefordert hat. */
  assets?: { path: string; bytes: Uint8Array }[];
  state: FolderSyncState | null;
  /** Erstes Verbinden von Datei und Eintrag: welche Seite gilt? Ohne Angabe: Konflikt. */
  prefer?: FolderSide;
  /** Entscheidungen für Konflikte (Pfad → Seite). */
  resolve?: Record<string, FolderSide>;
  folderField?: string;
  apply: boolean;
}

// ================= Literatur (ADR-0073) =================

export interface BibImportInput {
  text: string;
  format?: 'auto' | 'bibtex' | 'ris';
  apply: boolean;
  /** Neue Quellen diesem Projekt zuordnen. */
  projectId?: string;
}

export interface BibImportItem {
  title: string;
  authors: string;
  year: number | null;
  kind: SourceKind;
  key: string;
  /** Vorhandene Quelle mit gleicher DOI, ISBN oder gleichem Titel und Jahr (wird nicht eingelesen). */
  duplicateOf: { id: string; label: string } | null;
}

export interface BibImportResult {
  format: 'bibtex' | 'ris';
  executed: boolean;
  total: number;
  created: number;
  duplicates: number;
  newPersons: number;
  /** Höchstens 500 für die Vorschau. */
  items: BibImportItem[];
  problems: string[];
  errors: string[];
  txId?: string;
}

export interface BibExportInput {
  format: 'bibtex' | 'ris' | 'apa';
  recordIds?: string[];
  projectId?: string;
}

export interface BibExportResult {
  text: string;
  count: number;
  /** Nur APA: Verzeichnis als Markdown (*kursiv*) und als Textteile für die Anzeige. */
  markdown?: string;
  entries?: Run[][];
  /** Quellen ohne Zitierschlüssel (beim BibTeX-Export vorgeschlagen, nicht gespeichert). */
  missingKeys: number;
}

export interface CiteHit {
  appId: string;
  tableId: string;
  recordId: string;
  key: string;
  title: string;
  /** Kurzbeleg ohne Fundstelle, z. B. „Ahrens, 2017“. */
  short: string;
}

export interface CiteUsage {
  appId: string;
  appName: string;
  tableId: string;
  recordId: string;
  label: string;
}

export const CITE_RESOLVE_LIMIT = 200;

/** Stage-Contracts eines ICM-Workflows (ADR-0075). */
export interface IcmContracts {
  workflowId: string;
  name: string;
  /** Ordner, in dem die Dateien liegen (erster Pfadteil). */
  folder: string;
  files: IcmFile[];
  /** Hinweise auf Lücken (fehlende Inputs, Outputs, doppelte Nummern). */
  problems: string[];
}

export interface FolderSyncResult {
  executed: boolean;
  counts: { imported: number; exported: number; removedRecords: number; removedFiles: number; conflicts: number };
  conflicts: { path: string; recordId: string; title: string; reason: FolderConflictReason }[];
  /** Anhänge, die für das Einlesen gebraucht werden (Pfade im Ordner). */
  needAssets: string[];
  /** Zu schreibende Dateien (Notizen und fehlende Anhänge). */
  writes: { path: string; bytes: Uint8Array }[];
  /** Zu löschende Dateien. */
  deletes: string[];
  /** Neuer Stand – erst speichern, wenn alle Schreib- und Löschvorgänge gelungen sind. */
  state: FolderSyncState;
  /** Transaktionen in Ausführungsreihenfolge – Rückgängig in umgekehrter Reihenfolge. */
  txIds: string[];
  problems: { path: string; message: string }[];
}

/** Ergebnis des Einlesens von .md-Dateien (ADR-0063); Fehler je Datei bzw. je Zeile mit Dateinamen. */
export interface DocumentImportResult {
  executed: boolean;
  txId?: string;
  files: number;
  fileErrors: { file: string; message: string }[];
  ignored: string[];
  tables: { tableId: string; name: string; create: number; update: number; remove: number; removeSample: string[]; skipped: number; unchanged: number; errors: { row: number; message: string; file?: string }[] }[];
  /** Übernommene Anhänge (ADR-0067). */
  attachments?: number;
  /** Verlinkte Anhänge, die weder in der Auswahl noch beim Eintrag vorhanden sind. */
  missingFiles?: string[];
}

export class SessionService {
  constructor(
    private readonly svc: ForgeService,
    readonly session: Session,
  ) {}

  private get ws(): Workspace {
    return this.svc.workspace;
  }

  private requireDesigner(): ForgeError | null {
    return this.session.role === 'designer' ? null : denied(this.session.role);
  }

  // ================= Apps und Definitionen =================

  async listApps(): Promise<AppSummary[]> {
    return (await listApps(this.ws)).map((a) => {
      const def = JSON.parse(a.definition) as AppDefinition;
      return { id: a.id, key: a.key, name: def.app.name, revision: a.activeRevision, hasDraft: a.hasDraft };
    });
  }

  async getDefinition(appId: string, which: 'active' | 'draft' = 'active'): Promise<AppDefinition> {
    if (which === 'draft') {
      const d = await loadDraft(this.ws, appId);
      if (d) return JSON.parse(d.definition) as AppDefinition;
    }
    return (await this.svc.model(appId)).def;
  }

  async installApp(definition: unknown, source: 'template' | 'import' | 'studio' | 'ai' = 'template'): Promise<Result<string>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const txId = newTxId(this.ws);
    const r = await createApp(this.ws, definition, { actor: this.session.actor, source, txId });
    if (!r.ok) return r;
    this.svc.invalidate(r.value.model.def.app.id);
    await this.svc.emitTx(txId, this.session.origin);
    return ok(r.value.model.def.app.id);
  }

  /**
   * App endgültig löschen (Stufe A2, ADR-0048, nur Designer): Bestätigung durch den Namen der App, vorher ein Schnappschuss
   * (wiederherstellbar unter „Daten & Sicherung“), dann alles in einer Transaktion – Daten, Struktur, Journal der App.
   * Freigaben von HTML-Apps und REST-API sowie Verbindungen auf diese App werden bereinigt.
   */
  async deleteApp(appId: string, opts: { confirmName: string }): Promise<Result<DeletedApp & { snapshot: string | null }>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const app = (await this.listApps()).find((a) => a.id === appId);
    if (!app) return err(forgeError('app.missing', 'App nicht gefunden'));
    if (String(opts.confirmName ?? '').trim() !== app.name) return err(forgeError('command.confirm', `Zur Bestätigung den Namen der App „${app.name}“ eintippen`));
    let snapshot: string | null = null;
    if (this.svc.options.snapshots) snapshot = (await this.svc.options.snapshots.put(await this.ws.storage.snapshot(), { reason: `Vor dem Löschen der App „${app.name}“`, createdAt: this.ws.nowIso() })).ref;
    const r = await inWriteTransaction(this.ws, this.session.actor, (tx, ctx) => deleteAppTx(tx, ctx, appId));
    if (!r.ok) return r;
    this.svc.invalidate(appId);
    // Verweise anderer Bereiche auf die gelöschte App entfernen
    for (const h of await this.listHtmlApps()) {
      if (h.grants.some((g) => g.appId === appId)) await inWriteTransaction(this.ws, this.session.actor, (tx, ctx) => setHtmlGrants(tx, ctx, h.id, h.grants.filter((g) => g.appId !== appId)));
      if (h.embed?.appId === appId) await inWriteTransaction(this.ws, this.session.actor, (tx, ctx) => setHtmlEmbed(tx, ctx, h.id, null));
    }
    const rest = await this.restApiSettings();
    if (rest.grants.some((g) => g.appId === appId)) await updateWorkspaceSettings(this.ws, { restApi: { ...rest, grants: rest.grants.filter((g) => g.appId !== appId) } });
    const conns = await this.listConnections();
    if (conns.some((c) => c.target.appId === appId)) await updateWorkspaceSettings(this.ws, { connections: conns.filter((c) => c.target.appId !== appId) });
    await this.dropAppleLinks((l) => l.appId === appId);
    return ok({ ...r.value, snapshot });
  }

  // ================= Studio: Entwurf → Plan → Veröffentlichen =================

  /** Speichert einen Entwurf (auch unvollständig) und liefert den Validierungsbericht. Ändert keine Fachdaten. */
  async saveDraft(appId: string, draft: unknown): Promise<Result<ValidationReport>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    if (typeof draft !== 'object' || draft === null || Array.isArray(draft)) return err(forgeError('draft.not_object', 'Entwurf muss ein JSON-Objekt sein'));
    const json = JSON.stringify(draft);
    if (new TextEncoder().encode(json).length > 5 * 1024 * 1024) return err(forgeError('draft.too_large', 'Entwurf größer als 5 MB'));
    await saveDraft(this.ws, appId, json, this.session.actor);
    return ok(validateDefinition(draft));
  }

  async discardDraft(appId: string): Promise<Result<true>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    await deleteDraft(this.ws, appId);
    return ok(true);
  }

  async relationUsage(appId:string, relationId:string) {
    const model=await this.svc.model(appId);
    const rel=model.relations.get(relationId);
    if(!rel) throw new Error('Beziehung wurde nicht veröffentlicht.');
    return this.ws.storage.transaction(tx=>relationUsage(tx,rel),'read');
  }

  async planPublish(appId: string): Promise<Result<MigrationPlan>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const d = await loadDraft(this.ws, appId);
    if (!d) return err(forgeError('draft.none', 'Kein Entwurf vorhanden'));
    const p = await planMigration(this.ws, appId, d.definition);
    return p.ok ? ok(p.value.plan) : p;
  }

  async publish(appId: string, opts: { expectedDefinitionHash: string; confirmedSteps: readonly string[] }): Promise<Result<{ revision: number; migrationId: string }>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const d = await loadDraft(this.ws, appId);
    if (!d) return err(forgeError('draft.none', 'Kein Entwurf vorhanden'));
    const txId = newTxId(this.ws);
    const r = await applyMigration(this.ws, appId, d.definition, {
      actor: this.session.actor,
      confirmedSteps: opts.confirmedSteps,
      expectedDefinitionHash: opts.expectedDefinitionHash,
      source: 'studio',
      ...this.migrationSnapshot(),
      afterApply: (tx) => deleteDraftTx(tx, appId,d.definition),
      txId,
    });
    if (!r.ok) return r;
    this.svc.invalidate(appId);
    await this.svc.emitTx(txId, this.session.origin);
    return ok({ revision: r.value.model.def.app.revision, migrationId: r.value.migrationId });
  }

  /** Schnappschuss vor einer Veröffentlichung (wenn Schnappschüsse verfügbar sind). */
  private migrationSnapshot(): { storeSnapshot?: (bytes: Uint8Array, plan: MigrationPlan) => Promise<string> } {
    const snaps = this.svc.options.snapshots;
    if (!snaps) return {};
    return {
      storeSnapshot: async (bytes: Uint8Array, plan: MigrationPlan) =>
        (await snaps.put(bytes, { reason: `Vor Veröffentlichung Revision ${plan.toRevision} (${plan.severity === 'safe' ? 'sicher' : plan.severity === 'lossy' ? 'verlustbehaftet' : 'destruktiv'})`, createdAt: this.ws.nowIso() })).ref,
    };
  }

  // ================= Runtime: Lesen =================

  async query(appId: string, spec: QuerySpec): Promise<QueryResult> {
    const model = await this.svc.model(appId);
    const tm = requireTable(model, spec.tableId);
    // Relative Datumswerte („heute − 7 Tage“, ADR-0034) gegen heute auflösen
    const resolved: QuerySpec = spec.where ? { ...spec, where: resolveRelativeDates(spec.where, this.today()) } : spec;
    return this.ws.storage.transaction(async (tx) => {
      const r = await runQuery(tx, tm, resolved);
      return { ...r, records: await computeFormulas(tx, model, tm, r.records, this.today()) };
    }, 'read');
  }

  async getRecord(appId: string, tableId: string, recordId: string): Promise<RecordData | null> {
    const model = await this.svc.model(appId);
    const tm = requireTable(model, tableId);
    return this.ws.storage.transaction(async (tx) => {
      const r = await getRecord(tx, tm, recordId);
      return r ? ((await computeFormulas(tx, model, tm, [r], this.today()))[0] ?? null) : null;
    }, 'read');
  }

  /** Heutiges Datum (lokale Zeitzone) für TODAY() – über die injizierte Uhr, damit Tests deterministisch sind. */
  private today(): string {
    const d = new Date(this.ws.clock.nowMs());
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // ================= Verknüpfungen (Stufe A) =================

  private async referenceRecord(tx: SqlTx, model: AppModel, p: ReferencePoint) {
    const tm = model.tables.get(p.tableId);
    if (!tm || tm.table.archived) return null;
    const r = await getRecord(tx, tm, p.recordId);
    if (!r) return null;
    const name = (await recordLabels(tx, tm, [r.id]))[r.id] || '(ohne Namen)';
    const parts: { id: string; label: string }[] = [];
    if (model.def['x-cuong-crm'] === 1 && tm.table.key === 'kontakte') {
      for (const [fieldKey, prefix] of [['verlauf','Gespräch'], ['termine','Erinnerung']] as const) {
        const f = tm.table.fields.find(f => f.key === fieldKey && !f.archived);
        const raw = f && r.values[f.id];
        if (typeof raw !== 'string') continue;
        let items: unknown;
        try { items = JSON.parse(raw); } catch { continue; }
        if (!Array.isArray(items)) continue;
        for (const item of items) {
          if (!item || typeof item.id !== 'string' || item.hidden) continue;
          parts.push({ id: fieldKey + '/' + item.id, label: [prefix, item.date, item.kind, item.reason || item.note].filter(Boolean).join(' · ') });
        }
      }
    }
    const part = parts.find(part => part.id === p.part);
    if (p.part && !part) return null;
    return { label: [model.def.app.name, tm.table.name, name, part?.label].filter(Boolean).join(' · '), parts };
  }

  async referenceInfo(p: ReferencePoint) {
    if (!(await this.listApps()).some(a => a.id === p.appId)) return null;
    const model = await this.svc.model(p.appId);
    return this.ws.storage.transaction(tx => this.referenceRecord(tx, model, p), 'read');
  }

  async appReferences(p: ReferencePoint) {
    return this.ws.storage.transaction(tx => readAppReferences(tx, p), 'read');
  }

  async editAppReference(source: ReferencePoint, target: ReferencePoint, remove: boolean) {
    if (source.appId === target.appId) return err(forgeError('reference.same_app', 'Bitte einen Eintrag einer anderen App wählen.'));
    const models = remove ? [] : await Promise.all([this.svc.model(source.appId), this.svc.model(target.appId)]);
    return inWriteTransaction(this.ws, this.session.actor, async (tx, ctx) => {
      if (!remove && (!(await this.referenceRecord(tx, models[0]!, source)) || !(await this.referenceRecord(tx, models[1]!, target)))) {
        fail(forgeError('reference.missing', 'Dieser Eintrag ist nicht mehr verfügbar.'));
      }
      await changeAppReference(tx, ctx, source, target, remove);
      return true;
    });
  }

  /** Anzeigenamen (Primärfeld) für Datensatz-IDs einer Tabelle. */
  async lookupLabels(appId: string, tableId: string, ids: readonly string[], fieldId?: string): Promise<Record<string, string>> {
    const tm = requireTable(await this.svc.model(appId), tableId);
    return this.ws.storage.transaction((tx) => recordLabels(tx, tm, ids, undefined, fieldId), 'read');
  }

  /** Auswahlliste für ein Verknüpfungsfeld (lebende Datensätze der Zieltabelle). */
  async recordOptions(appId: string, tableId: string, search?: string, details?: boolean): Promise<{ id: string; label: string }[]> {
    const tm = requireTable(await this.svc.model(appId), tableId);
    return this.ws.storage.transaction((tx) => recordOptions(tx, tm, { search, details }), 'read');
  }

  // ================= Dateien (Stufe F1) =================

  /**
   * Legt eine Datei im Blob-Store ab und registriert sie. Liefert den kodierten Verweis für ein Datei-/Bildfeld.
   * Grenzen und Bildformate prüft der Feldtyp beim Speichern des Eintrags; hier nur die absolute Obergrenze.
   */
  async putFile(bytes: Uint8Array, mime: string, name: string): Promise<Result<string>> {
    const store = this.svc.options.blobs;
    if (!store) return err(forgeError('file.unavailable', 'Dateiablage ist in dieser Umgebung nicht verfügbar'));
    if (!bytes.byteLength) return err(forgeError('file.empty', 'Die Datei ist leer'));
    if (bytes.byteLength > MAX_FILE_BYTES) return err(forgeError('file.too_large', 'Datei größer als 100 MB'));
    const m = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/.test(mime.toLowerCase()) ? mime.toLowerCase() : 'application/octet-stream';
    const { sha256, size } = await store.put(bytes);
    await this.ws.storage.transaction((tx) => registerBlob(tx, { sha256, size, mime: m, createdAt: this.ws.nowIso() }), 'write');
    return ok(encodeFileRef({ sha256, size, mime: m, name: cleanFileName(name) }));
  }

  /** Versionen eines Datei-/Bildfelds (neueste zuerst), aus dem Journal. */
  async fileHistory(appId: string, tableId: string, recordId: string, fieldId: string): Promise<FieldVersion[]> {
    const tm = requireTable(await this.svc.model(appId), tableId);
    return this.ws.storage.transaction((tx) => fieldHistory(tx, tm, recordId, fieldId), 'read');
  }

  /** Bytes einer Datei (Hash geprüft); null, wenn sie fehlt oder beschädigt ist. */
  async getFile(sha256: string): Promise<Uint8Array | null> {
    if (!isSha256(sha256) || !this.svc.options.blobs) return null;
    return this.svc.options.blobs.get(sha256);
  }

  /** Unbenutzte Dateien entfernen (nicht referenziert, nicht im Journal, älter als `graceDays`). */
  async collectGarbage(graceDays = 7): Promise<Result<{ files: number; bytes: number }>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const store = this.svc.options.blobs;
    if (!store) return ok({ files: 0, bytes: 0 });
    const models = await Promise.all((await this.listApps()).map((a) => this.svc.model(a.id)));
    const cutoff = new Date(this.ws.clock.nowMs() - graceDays * 86_400_000).toISOString();
    const unused = await this.ws.storage.transaction((tx) => unusedBlobs(tx, models, cutoff), 'read');
    let bytes = 0;
    for (const b of unused) {
      await this.ws.storage.transaction((tx) => deleteBlobMeta(tx, b.sha256), 'write');
      await store.delete(b.sha256);
      bytes += b.size;
    }
    return ok({ files: unused.length, bytes });
  }

  /** Für den Systemzustand: verwiesene, aber fehlende/beschädigte Dateien; aufräumbare Dateien. */
  private async fileFacts(models: AppModel[]): Promise<{ missing: number; unused: number; unusedBytes: number; total: number }> {
    const store = this.svc.options.blobs;
    if (!store) return { missing: 0, unused: 0, unusedBytes: 0, total: 0 };
    const cutoff = new Date(this.ws.clock.nowMs() - 7 * 86_400_000).toISOString();
    const { used, unused, total } = await this.ws.storage.transaction(async (tx) => ({ used: await referencedBlobs(tx, models), unused: await unusedBlobs(tx, models, cutoff), total: (await listBlobMeta(tx)).length }), 'read');
    let missing = 0;
    for (const sha of used) if (!(await store.has(sha))) missing++;
    return { missing, unused: unused.length, unusedBytes: unused.reduce((n, b) => n + b.size, 0), total };
  }

  // ================= Vorlagen (Stufe E3) =================

  /** Vorlage aus der aktiven Revision einer App; optional mit den aktuellen Einträgen als Beispieldaten. */
  async exportTemplate(appId: string, meta: { name: string; description?: string; withData?: boolean }): Promise<Result<AppTemplate>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const model = await this.svc.model(appId);
    let sample: Record<string, TemplateRecord[]> | undefined;
    if (meta.withData) {
      sample = {};
      await this.ws.storage.transaction(async (tx) => {
        for (const tm of model.tables.values()) {
          if (tm.table.archived) continue;
          const rows: TemplateRecord[] = [];
          for (const r of await listRecordsForExport(tx, tm)) {
            if (r.deletedAt) continue;
            const values: Record<string, JsonCell> = {};
            for (const m of tm.ordered) {
              if (!m.writable || r.values[m.field.id] === undefined || r.values[m.field.id] === null) continue;
              if (m.field.type === 'file' || m.field.type === 'image') continue; // Dateien stecken nicht in der Vorlage
              values[m.field.id] = m.module.toJson(r.values[m.field.id]!, m.spec) as JsonCell;
            }
            rows.push({ id: r.id, values });
          }
          if (rows.length) sample![tm.table.id] = rows;
        }
      }, 'read');
    }
    return buildTemplate(model.def, { name: meta.name, ...(meta.description ? { description: meta.description } : {}), createdAt: this.ws.nowIso(), forgeVersion: this.svc.options.forgeVersion }, sample);
  }

  /** Speichert eine Vorlage im Arbeitsbereich (geprüft: Form, Größe, Definition). */
  async saveTemplate(input: unknown): Promise<Result<{ id: string }>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const json = JSON.stringify(input);
    const t = parseTemplate(input, new TextEncoder().encode(json).byteLength);
    if (!t.ok) return t;
    const loaded = loadDefinition(t.value.definition);
    if (!loaded.valid) return err(forgeError('template.definition', `Definition der Vorlage ungültig: ${loaded.issues.find((i) => i.severity === 'error')?.message ?? 'unbekannt'}`));
    const id = newId('tpl', this.ws.random);
    await this.ws.storage.transaction((tx) => insertTemplate(tx, { id, name: t.value.template.name, ...(t.value.template.description ? { description: t.value.template.description } : {}), payload: json, createdAt: this.ws.nowIso(), createdBy: this.session.actor }), 'write');
    return ok({ id });
  }

  async listTemplates(): Promise<StoredTemplate[]> {
    return this.ws.storage.transaction((tx) => listTemplates(tx), 'read');
  }

  async getTemplate(id: string): Promise<Result<AppTemplate>> {
    const payload = await this.ws.storage.transaction((tx) => loadTemplatePayload(tx, id), 'read');
    if (!payload) return err(forgeError('template.missing', 'Vorlage nicht gefunden'));
    return parseTemplate(JSON.parse(payload));
  }

  async deleteTemplate(id: string): Promise<Result<true>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const done = await this.ws.storage.transaction((tx) => deleteTemplate(tx, id), 'write');
    return done ? ok(true) : err(forgeError('template.missing', 'Vorlage nicht gefunden'));
  }

  /**
   * Installiert eine Vorlage als NEUE App (alle IDs neu). Beispieldaten werden in EINER Transaktion mit denselben
   * Prüfungen wie beim Anlegen übernommen; scheitert ein Datensatz, bleibt die App leer und die Meldung nennt den Grund.
   */
  async installTemplate(input: unknown, opts: { name?: string; withData?: boolean } = {}): Promise<Result<{ appId: string; records: number; dataError?: string }>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const t = parseTemplate(input);
    if (!t.ok) return t;
    const apps = await this.listApps();
    const inst = instantiateTemplate(t.value, { ...(opts.name ? { name: opts.name } : {}), takenKeys: new Set(apps.map((a) => a.key)), takenNames: new Set(apps.map((a) => a.name)), random: this.ws.random, nowIso: this.ws.nowIso() });
    const installed = await this.installApp(inst.definition, 'template');
    if (!installed.ok) return installed;
    const appId = installed.value;
    if (opts.withData === false || !Object.keys(inst.sampleData).length) return ok({ appId, records: 0 });
    const model = await this.svc.model(appId);
    const txId = newTxId(this.ws);
    const r = await inWriteTransaction(this.ws, this.session.actor, async (tx, ctx) => importSample(tx, ctx, model, inst.sampleData), undefined, { txId });
    if (!r.ok) return ok({ appId, records: 0, dataError: r.error.message });
    await this.svc.emitTx(txId, this.session.origin);
    return ok({ appId, records: r.value });
  }

  // ================= Nexus (Stufe E2) =================

  /** Startseite: Apps mit Kennzahlen, zuletzt bearbeitete Einträge (über alle Apps). */
  async nexus(recentLimit = 12): Promise<NexusOverview> {
    const apps = await this.listApps();
    const models = await Promise.all(apps.map((a) => this.svc.model(a.id)));
    return this.ws.storage.transaction(async (tx) => {
      const overview: NexusOverview['apps'] = [];
      for (const [i, a] of apps.entries()) {
        overview.push({ appId: a.id, name: a.name, hasDraft: a.hasDraft, tables: await tableStats(tx, models[i]!), lastChangeAt: await lastChangeAt(tx, a.id), dashboards: (models[i]!.def.dashboards ?? []).map((d) => ({ id: d.id, name: d.name })) });
      }
      return { apps: overview, recent: await recentRecords(tx, models, recentLimit) };
    }, 'read');
  }

  // ================= Befehlsmenü (ADR-0084) =================

  /** Apps, Tabellen und Dashboards für das Befehlsmenü; `quick` = Schnellanlage mit nur einem Titel möglich. */
  async commandTargets(): Promise<CommandTarget[]> {
    const out: CommandTarget[] = [];
    for (const a of await this.listApps()) {
      const m = await this.svc.model(a.id);
      const tables = m.def.tables
        .filter((t) => !t.archived)
        .map((t) => ({ tableId: t.id, name: t.name, quick: quickCreateProblem(t) === null }));
      out.push({ appId: a.id, name: a.name, tables, dashboards: (m.def.dashboards ?? []).map((d) => ({ id: d.id, name: d.name })) });
    }
    return out;
  }

  /**
   * Schnellanlage (ADR-0084): neuer Eintrag nur mit dem Titel im Primärfeld – als gewöhnlicher Command mit Journal und Rückgängig.
   * Braucht die Tabelle mehr (Pflichtfeld ohne Standardwert, Primärfeld kein Text), lehnt sie mit `quick.needs_form` ab.
   */
  async quickCreate(appId: string, tableId: string, title: string): Promise<Result<{ recordId: string; txId: string }>> {
    const text = String(title ?? '').trim();
    if (!text) return err(forgeError('quick.empty', 'Bitte einen Titel eingeben'));
    let tm: TableModel;
    try {
      tm = requireTable(await this.svc.model(String(appId ?? '')), String(tableId ?? ''));
    } catch {
      return err(forgeError('quick.not_found', 'Tabelle nicht gefunden'));
    }
    const problem = quickCreateProblem(tm.table);
    if (problem) return err(forgeError('quick.needs_form', problem));
    const r = await this.execute({ type: 'record.create', appId, tableId, values: { [tm.table.primaryFieldId]: text } as FieldValues });
    if (!r.ok) return err(r.fieldIssues?.length ? forgeError('quick.needs_form', `Bitte im Formular ausfüllen: ${r.error.message}`) : r.error);
    return ok({ recordId: r.record!.id, txId: r.txId });
  }

  // ================= Direktbearbeitung (ADR-0086) =================

  /**
   * Ein Feld eines Eintrags direkt in der Tabelle ändern: gewöhnliches `record.update` mit erwarteter Version
   * (Journal, Rückgängig, Synchronisation). Nur einzeilige Feldarten (`cell.not_editable` sonst).
   */
  async updateCell(appId: string, tableId: string, recordId: string, fieldId: string, value: unknown, expectedVersion: number): Promise<CommandResult> {
    const t = await this.tableDef(appId, tableId);
    if (!t) return { ok: false, error: forgeError('cell.not_found', 'Tabelle nicht gefunden') };
    const def = (await this.svc.model(appId)).def;
    const problem = inlineEditProblem(t.fields.find((f) => f.id === fieldId), def);
    if (problem) return { ok: false, error: forgeError('cell.not_editable', problem) };
    return this.execute({ type: 'record.update', appId, tableId, recordId, patch: { [fieldId]: value } as FieldValues, expectedVersion });
  }

  // ================= Nexus persönlich (ADR-0085) =================

  /** Favoriten, Fällig-Quellen und Kartenanordnung – Workspace-Einstellung `nexus` (pro Gerät, nicht synchronisiert). */
  async nexusSettings(): Promise<NexusSettings> {
    const raw = (await getWorkspaceSettings(this.ws)).nexus;
    const calendar = readCalendarSources((raw as { calendar?: unknown } | undefined)?.calendar);
    return { ...readNexusSettings(raw), ...(calendar ? { calendar } : {}) };
  }

  /** Ersetzt die übergebenen Teile; Fällig-Quellen werden gegen die Tabellen geprüft (`nexus.due_field`, `nexus.done_field`, `nexus.due_table`). */
  async updateNexusSettings(patch: Partial<NexusSettings>): Promise<Result<NexusSettings>> {
    const cur = await this.nexusSettings();
    const merged = { ...cur, ...(patch ?? {}) };
    const calendar = readCalendarSources((merged as { calendar?: unknown }).calendar);
    const next: NexusSettings = { ...readNexusSettings(merged), ...(calendar ? { calendar } : {}) };
    for (const s of next.due) {
      const t = await this.tableDef(s.appId, s.tableId);
      const problem = dueSourceProblem(s, t);
      if (problem) return err(forgeError(problem.code, problem.message));
    }
    for (const s of next.calendar ?? []) {
      const problem = calendarSourceProblem(s, await this.tableDef(s.appId, s.tableId));
      if (problem) return err(forgeError(problem.code, problem.message));
    }
    // Arrays werden ersetzt, Objekte zusammengeführt: ohne eigene Wahl Kalenderquellen entfernen (null)
    await updateWorkspaceSettings(this.ws, { nexus: { ...next, calendar: next.calendar ?? null } });
    return ok(next);
  }

  private async tableDef(appId: string, tableId: string): Promise<TableDef | undefined> {
    try {
      return (await this.svc.model(String(appId ?? ''))).def.tables.find((t) => t.id === tableId);
    } catch {
      return undefined;
    }
  }

  /** Favorit umschalten (Eintrag, Tabelle, Dashboard). */
  async toggleFavorite(f: NexusFavorite): Promise<Result<{ favorite: boolean }>> {
    const fav = normalizeFavorite(f);
    if (!fav) return err(forgeError('nexus.favorite', 'Ungültiger Favorit'));
    const cur = await this.nexusSettings();
    const r = toggleFavoriteIn(cur.favorites, fav);
    await updateWorkspaceSettings(this.ws, { nexus: { ...cur, favorites: r.list } });
    return ok({ favorite: r.favorite });
  }

  /** Favoriten mit Bezeichnung; gelöschte oder unbekannte Ziele fallen aus der Anzeige (bleiben gespeichert, bis man sie entfernt). */
  async favorites(): Promise<FavoriteView[]> {
    const { favorites } = await this.nexusSettings();
    const apps = new Map((await this.listApps()).map((a) => [a.id, a.name]));
    const out: FavoriteView[] = [];
    for (const f of favorites) {
      const appName = apps.get(f.appId);
      if (appName === undefined) continue;
      const model = await this.svc.model(f.appId);
      const key = favoriteKey(f);
      if (f.kind === 'dashboard') {
        const d = (model.def.dashboards ?? []).find((x) => x.id === f.dashboardId);
        if (d) out.push({ ...f, key, label: d.name, appName, detail: appName });
        continue;
      }
      const tm = model.tables.get(f.tableId!);
      if (!tm || tm.table.archived) continue;
      if (f.kind === 'table') {
        out.push({ ...f, key, label: tm.table.name, appName, detail: appName });
        continue;
      }
      const label = await this.ws.storage.transaction(async (tx) => {
        const r = await getRecord(tx, tm, f.recordId!);
        return r ? (await recordLabels(tx, tm, [r.id]))[r.id] || '(ohne Namen)' : null;
      }, 'read');
      if (label !== null) out.push({ ...f, key, label, appName, detail: `${appName} · ${tm.table.name}` });
    }
    return out;
  }

  /** Tabellen mit Datumsfeldern als Kandidaten für „Fällig“, mit Vorschlag für Datums- und Erledigt-Feld. */
  async dueCandidates(): Promise<DueCandidate[]> {
    const out: DueCandidate[] = [];
    for (const a of await this.listApps()) {
      const def = (await this.svc.model(a.id)).def;
      const tables: DueCandidate['tables'] = [];
      for (const t of def.tables) {
        const suggestion = suggestDueSource(a.id, t);
        if (!suggestion) continue;
        tables.push({
          tableId: t.id,
          name: t.name,
          dateFields: t.fields.filter(isDateField).map((f) => ({ id: f.id, label: f.label })),
          doneFields: t.fields.filter((f) => doneValue(f) !== null).map((f) => ({ id: f.id, label: f.label })),
          suggestion,
        });
      }
      if (tables.length) out.push({ appId: a.id, name: a.name, tables });
    }
    return out;
  }

  /**
   * Fälliges über alle gewählten Tabellen: überfällig, heute und die nächsten `days` Tage, ohne erledigte Einträge.
   * Zeitpunkte zählen nach dem lokalen Kalendertag dieses Geräts.
   */
  async dueItems(days = DUE_DAYS_DEFAULT): Promise<DueOverview> {
    const span = Math.min(DUE_DAYS_MAX, Math.max(0, Math.floor(Number(days) || 0)));
    const today = this.today();
    const open = await this.openDue(DUE_PER_SOURCE, (f, type) => [
      { op: 'is_not_empty', field: f.id },
      { op: 'lt', field: f.id, value: dueUpperBound(today, span, type) },
    ]);
    const items: DueItem[] = open.rows.flatMap(({ time: _, day, ...x }) => {
      const bucket = dueBucket(day, today, span);
      return bucket && day ? [{ ...x, day, bucket }] : [];
    });
    items.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.label.localeCompare(b.label, 'de')));
    return { today, days: span, sources: (await this.nexusSettings()).due.length, items: items.slice(0, DUE_LIMIT), truncated: open.truncated || items.length > DUE_LIMIT };
  }

  /**
   * Nicht erledigte Einträge der Aufgabenquellen, je Quelle nach Datum – Grundlage für „Fällig“, Aufgaben und Mitteilungen.
   * `range` grenzt über das Datumsfeld ein.
   */
  private async openDue(limit: number, range: (dateField: FieldDef, type: 'date' | 'datetime') => Filter[]): Promise<{ rows: OpenDue[]; sources: { appId: string; appName: string; table: TableDef; type: 'date' | 'datetime' }[]; truncated: boolean }> {
    const apps = new Map((await this.listApps()).map((a) => [a.id, a.name]));
    const rows: OpenDue[] = [];
    const sources: { appId: string; appName: string; table: TableDef; type: 'date' | 'datetime' }[] = [];
    let truncated = false;
    for (const s of (await this.nexusSettings()).due) {
      const appName = apps.get(s.appId);
      if (appName === undefined) continue;
      const tm = (await this.svc.model(s.appId)).tables.get(s.tableId);
      if (!tm || dueSourceProblem(s, tm.table)) continue;
      const dateField = tm.table.fields.find((f) => f.id === s.dateFieldId)!;
      const type = dateField.type as 'date' | 'datetime';
      const moment = dueMoment(tm.table, dateField);
      const args = range(dateField, type);
      sources.push({ appId: s.appId, appName, table: tm.table, type });
      const doneField = s.doneFieldId ? tm.table.fields.find((f) => f.id === s.doneFieldId) : undefined;
      if (doneField) {
        const values = doneValues(doneField);
        if (doneField.type === 'boolean') args.push({ op: 'neq', field: doneField.id, value: true });
        else if (values.length) args.push({ op: 'nin', field: doneField.id, value: values });
      }
      await this.ws.storage.transaction(async (tx) => {
        const q = await runQuery(tx, tm, { tableId: s.tableId, ...(args.length ? { where: { op: 'and', args } } : {}), orderBy: [{ fieldId: dateField.id, dir: 'asc' }], limit });
        if (q.total > q.records.length) truncated = true;
        const labels = await recordLabels(tx, tm, q.records.map((r) => r.id));
        for (const r of q.records) {
          if (isDone(doneField, r.values[doneField?.id ?? ''])) continue;
          rows.push({ appId: s.appId, appName, tableId: s.tableId, tableName: tm.table.name, recordId: r.id, label: labels[r.id] || '(ohne Namen)', ...moment(r.values), canComplete: !!doneField });
        }
      }, 'read');
    }
    return { rows, sources, truncated };
  }

  /** Fälligen Eintrag abhaken: setzt das Erledigt-Feld als gewöhnlichen Command (Journal, Rückgängig, Sync). */
  async completeDue(appId: string, tableId: string, recordId: string): Promise<Result<{ txId: string }>> {
    const source = (await this.nexusSettings()).due.find((s) => s.appId === appId && s.tableId === tableId);
    const t = source?.doneFieldId ? await this.tableDef(appId, tableId) : undefined;
    const field = t?.fields.find((f) => f.id === source?.doneFieldId);
    const value = field ? doneValue(field) : null;
    if (!source || !field || value === null) return err(forgeError('nexus.no_done_field', 'Für diese Tabelle ist kein Erledigt-Feld gewählt'));
    const cur = await this.getRecord(appId, tableId, recordId);
    if (!cur) return err(forgeError('record.not_found', 'Eintrag nicht gefunden'));
    const r = await this.execute({ type: 'record.update', appId, tableId, recordId, patch: { [field.id]: value } as FieldValues, expectedVersion: cur.version });
    if (!r.ok) return err(r.error);
    return ok({ txId: r.txId });
  }

  // ================= Aufgaben zentral (ADR-0088) =================

  /** Alle offenen Einträge der Aufgabenquellen (auch später und ohne Datum), nach Tag sortiert. */
  async tasks(): Promise<TaskOverview> {
    const today = this.today();
    const open = await this.openDue(TASKS_PER_SOURCE, () => []);
    const items: TaskItem[] = open.rows.map(({ time: _, ...x }) => ({ ...x, bucket: taskBucket(x.day, today) }));
    const sources: TaskSourceView[] = open.sources.map(({ appId, appName, table, type }) => ({ appId, appName, tableId: table.id, tableName: table.name, quick: quickCreateProblem(table) === null, dateType: type }));
    // Mit Datum zuerst (aufsteigend), dann ohne Datum; gleicher Tag nach Titel
    items.sort((a, b) => (a.day === b.day ? a.label.localeCompare(b.label, 'de') : a.day === null ? 1 : b.day === null ? -1 : a.day < b.day ? -1 : 1));
    return { today, sources, items: items.slice(0, TASKS_LIMIT), truncated: open.truncated || items.length > TASKS_LIMIT };
  }

  /** Neue Aufgabe in einer Aufgabenquelle: Titel ins Primärfeld, optional Datum (ein `record.create`). */
  async addTask(appId: string, tableId: string, title: string, day: string | null): Promise<Result<{ recordId: string; txId: string }>> {
    const text = String(title ?? '').trim();
    if (!text) return err(forgeError('quick.empty', 'Bitte einen Titel eingeben'));
    const source = (await this.nexusSettings()).due.find((s) => s.appId === appId && s.tableId === tableId);
    const t = source ? await this.tableDef(appId, tableId) : undefined;
    if (!source || !t || dueSourceProblem(source, t)) return err(forgeError('tasks.no_source', 'Diese Tabelle ist keine Aufgabenquelle – bitte unter „Startseite anpassen“ wählen'));
    const problem = quickCreateProblem(t);
    if (problem) return err(forgeError('quick.needs_form', problem));
    const dateField = t.fields.find((f) => f.id === source.dateFieldId)!;
    const date = taskDateValue(day, dateField.type as 'date' | 'datetime');
    if (day && date === null) return err(forgeError('tasks.date', `Ungültiges Datum: „${day}“`));
    const r = await this.execute({ type: 'record.create', appId, tableId, values: { [t.primaryFieldId]: text, ...(date ? { [dateField.id]: date } : {}) } as FieldValues });
    if (!r.ok) return err(r.fieldIssues?.length ? forgeError('quick.needs_form', `Bitte im Formular ausfüllen: ${r.error.message}`) : r.error);
    return ok({ recordId: r.record!.id, txId: r.txId });
  }

  // ================= Planung: Tag und Woche (ADR-0096) =================

  private async planningSettings(): Promise<PlanningSettings> {
    return readPlanning((await getWorkspaceSettings(this.ws)).planning);
  }

  /**
   * Tag oder Woche planen: Termine (Kalenderquellen, die keine Aufgabenquellen sind), offene Aufgaben je Tag, Überfälliges,
   * Aufgaben ohne Datum, Fokus je Tag und „erledigt / geplant“ für den Zeitraum. Nur lesen.
   */
  async planning(from: string, days: 1 | 7): Promise<Result<PlanOverview>> {
    const bad = planRangeProblem(from, days);
    if (bad) return err(forgeError('planning.range', bad));
    const today = this.today();
    const range = planDays(from, days);
    const to = range[range.length - 1]!;
    const tasks = await this.tasks();
    const cal = await this.calendarEvents(from, to);
    if (!cal.ok) return cal;
    const settings = await this.nexusSettings();
    const isTaskTable = (appId: string, tableId: string) => settings.due.some((d) => d.appId === appId && d.tableId === tableId);
    const events = cal.value.events.filter((e) => !isTaskTable(e.appId, e.tableId));
    const plan = await this.planningSettings();
    const { blocks } = await this.planBlocks();
    const out: PlanDay[] = [];
    for (const day of range) {
      out.push({
        day,
        events: events.filter((e) => e.start <= day && e.end >= day),
        tasks: tasks.items.filter((i) => i.day === day),
        focus: await this.resolveFocus(plan.focus[day] ?? [], settings.due),
        blocks: blocks[day] ?? [],
      });
    }
    const done = await this.countDone(from, to, settings.due);
    const open = tasks.items.filter((i) => i.day !== null && i.day >= from && i.day <= to).length;
    return ok({
      today, from, to, days: out,
      overdue: tasks.items.filter((i) => i.day !== null && i.day < today),
      unplanned: tasks.items.filter((i) => i.day === null),
      progress: { done, planned: done + open },
      sources: tasks.sources,
      truncated: tasks.truncated || cal.value.truncated,
    });
  }

  /** Fokus-Einträge mit Titel, Ort und Erledigt-Status; gelöschte Einträge entfallen. */
  private async resolveFocus(refs: readonly PlanRef[], due: readonly DueSource[]): Promise<PlanFocusItem[]> {
    const apps = new Map((await this.listApps()).map((a) => [a.id, a.name]));
    const out: PlanFocusItem[] = [];
    for (const ref of refs) {
      const appName = apps.get(ref.appId);
      const tm = appName === undefined ? undefined : (await this.svc.model(ref.appId)).tables.get(ref.tableId);
      if (!tm || tm.table.archived) continue;
      const rec = await this.getRecord(ref.appId, ref.tableId, ref.recordId);
      if (!rec) continue;
      const label = (await this.ws.storage.transaction((tx) => recordLabels(tx, tm, [rec.id]), 'read'))[rec.id] || '(ohne Namen)';
      const src = due.find((d) => d.appId === ref.appId && d.tableId === ref.tableId);
      const doneField = src?.doneFieldId ? tm.table.fields.find((f) => f.id === src.doneFieldId) : undefined;
      out.push({ ...ref, appName: appName!, tableName: tm.table.name, label, done: !!doneField && isDone(doneField, rec.values[doneField.id]), canComplete: !!doneField });
    }
    return out;
  }

  /** Erledigte Einträge der Aufgabenquellen mit Fälligkeit im Zeitraum: Abfrage je Quelle mit Erledigt-Feld. */
  private async doneQueries(from: string, to: string, due: readonly DueSource[]): Promise<{ source: DueSource; tm: TableModel; dateField: FieldDef; where: Filter }[]> {
    const out: { source: DueSource; tm: TableModel; dateField: FieldDef; where: Filter }[] = [];
    for (const s of due) {
      const tm = (await this.svc.model(s.appId).catch(() => undefined))?.tables.get(s.tableId);
      if (!tm || dueSourceProblem(s, tm.table) || !s.doneFieldId) continue;
      const dateField = tm.table.fields.find((f) => f.id === s.dateFieldId)!;
      const doneField = tm.table.fields.find((f) => f.id === s.doneFieldId);
      if (!doneField) continue;
      const type = dateField.type as 'date' | 'datetime';
      const values = doneValues(doneField);
      const doneFilter: Filter | null = doneField.type === 'boolean' ? { op: 'eq', field: doneField.id, value: true } : values.length ? { op: 'in', field: doneField.id, value: values } : null;
      if (doneFilter) out.push({ source: s, tm, dateField, where: { op: 'and', args: [{ op: 'gte', field: dateField.id, value: dayBound(from, type) }, { op: 'lt', field: dateField.id, value: dayBound(shiftDay(to, 1), type) }, doneFilter] } });
    }
    return out;
  }

  private async countDone(from: string, to: string, due: readonly DueSource[]): Promise<number> {
    let n = 0;
    for (const { source, tm, where } of await this.doneQueries(from, to, due)) n += await this.ws.storage.transaction(async (tx) => (await runQuery(tx, tm, { tableId: source.tableId, where, limit: 1 })).total, 'read');
    return n;
  }

  /** Fokus eines Tages setzen (höchstens drei Einträge; leere Liste entfernt ihn). Gerätebezogene Einstellung, kein Command. */
  async setPlanFocus(day: string, refs: PlanRef[]): Promise<Result<PlanFocusItem[]>> {
    if (!isDay(day)) return err(forgeError('planning.range', 'Ungültiger Tag'));
    const list = Array.isArray(refs) ? refs : [];
    if (list.length > FOCUS_MAX) return err(forgeError('planning.focus_max', `Höchstens ${FOCUS_MAX} Einträge im Fokus`));
    for (const r of list) if (!r || !(await this.getRecord(String(r.appId), String(r.tableId), String(r.recordId)))) return err(forgeError('record.not_found', 'Eintrag nicht gefunden'));
    const cur = await this.planningSettings();
    const next = withFocus(cur, day, list, this.today());
    // json_patch führt Objekte zusammen: weggefallene Tage ausdrücklich mit null entfernen
    const patch: Record<string, PlanRef[] | null> = { ...next.focus };
    for (const d of Object.keys(cur.focus)) if (!(d in next.focus)) patch[d] = null;
    await updateWorkspaceSettings(this.ws, { planning: { focus: patch } });
    return ok(await this.resolveFocus(next.focus[day] ?? [], (await this.nexusSettings()).due));
  }

  /** Gespeicherte Zeitblöcke; `stored` nennt alle Tage in der Einstellung, auch leere. */
  private async planBlocks(): Promise<{ blocks: Record<string, PlanBlock[]>; stored: string[] }> {
    const raw = (await getWorkspaceSettings(this.ws)).planning;
    return { blocks: readBlocks(raw), stored: Object.keys((raw as { blocks?: object } | undefined)?.blocks ?? {}) };
  }

  /**
   * Zeitblock setzen oder entfernen (`null`, ADR-0116): wann an diesem Tag an dem Eintrag gearbeitet wird. Wie der Fokus eine
   * Einstellung, kein Command – Fälligkeit und Eintrag bleiben unverändert.
   */
  async setPlanBlock(day: string, ref: PlanRef, block: { at: string; minutes: number } | null): Promise<Result<PlanBlock | null>> {
    if (!isDay(day)) return err(forgeError('planning.range', 'Ungültiger Tag'));
    const to: PlanRef = { appId: String(ref?.appId ?? ''), tableId: String(ref?.tableId ?? ''), recordId: String(ref?.recordId ?? '') };
    const { blocks, stored } = await this.planBlocks();
    if (block) {
      const others = (blocks[day] ?? []).filter((b) => b.recordId !== to.recordId).length;
      const bad = blockProblem(block) ?? (others >= BLOCKS_PER_DAY ? `Höchstens ${BLOCKS_PER_DAY} Zeitblöcke an einem Tag` : null);
      if (bad) return err(forgeError('planning.block', bad));
      if (!(await this.getRecord(to.appId, to.tableId, to.recordId))) return err(forgeError('record.not_found', 'Eintrag nicht gefunden'));
    }
    await updateWorkspaceSettings(this.ws, { planning: { blocks: blockPatch(stored, day, to, block, this.today()) } });
    return ok(block && { ...to, at: block.at, minutes: block.minutes });
  }

  /** Aufgabe auf einen Tag verschieben oder das Datum entfernen (`record.update` mit Journal und Rückgängig). */
  async rescheduleTask(appId: string, tableId: string, recordId: string, day: string | null): Promise<Result<{ txId: string }>> {
    if (day !== null && !isDay(day)) return err(forgeError('tasks.date', `Ungültiges Datum: „${String(day)}“`));
    const source = (await this.nexusSettings()).due.find((s) => s.appId === appId && s.tableId === tableId);
    const t = source ? await this.tableDef(appId, tableId) : undefined;
    if (!source || !t || dueSourceProblem(source, t)) return err(forgeError('tasks.no_source', 'Diese Tabelle ist keine Aufgabenquelle – bitte unter „Startseite anpassen“ wählen'));
    const field = t.fields.find((f) => f.id === source.dateFieldId)!;
    const cur = await this.getRecord(appId, tableId, recordId);
    if (!cur) return err(forgeError('record.not_found', 'Eintrag nicht gefunden'));
    const value = rescheduleValue(cur.values[field.id], day, field.type as 'date' | 'datetime');
    const r = await this.execute({ type: 'record.update', appId, tableId, recordId, patch: { [field.id]: value } as FieldValues, expectedVersion: cur.version });
    if (!r.ok) return err(r.error);
    return ok({ txId: r.txId });
  }

  // ================= Skyline: der Tag als Stadt (ADR-0116) =================

  /**
   * Heute und die nächsten drei Tage: Termine, Aufgaben mit Uhrzeit und Zeitblöcke als Häuser, dazu Ganztägiges, Ziel des Tages
   * und die offenen Aufgaben, die noch keinen Platz haben. Nur lesen.
   */
  async skyline(): Promise<SkylineOverview> {
    const today = this.today();
    const days = Array.from({ length: SKYLINE_DAYS }, (_, i) => shiftDay(today, i));
    const last = days[days.length - 1]!;
    const { due } = await this.nexusSettings();
    const isTaskTable = (x: { appId: string; tableId: string }) => due.some((d) => d.appId === x.appId && d.tableId === x.tableId);

    const calendar = unwrap(await this.calendarEvents(today, last));
    const events = calendar.events.filter((e) => !isTaskTable(e));
    // Datiertes und Undatiertes getrennt: Viele Aufgaben ohne Datum verdrängen so keine fälligen
    const dated = await this.openDue(TASKS_PER_SOURCE, (f, type) => [{ op: 'is_not_empty', field: f.id }, { op: 'lt', field: f.id, value: dayBound(shiftDay(last, 1), type) }]);
    const undated = await this.openDue(DUE_PER_SOURCE, (f) => [{ op: 'is_empty', field: f.id }]);
    const tasks: SkylineTaskInput[] = [...dated.rows, ...undated.rows].map((t) => ({ ...t, done: false }));
    for (const { source, tm, dateField, where } of await this.doneQueries(today, last, due)) {
      const moment = dueMoment(tm.table, dateField);
      await this.ws.storage.transaction(async (tx) => {
        const q = await runQuery(tx, tm, { tableId: source.tableId, where, limit: TASKS_PER_SOURCE });
        const labels = await recordLabels(tx, tm, q.records.map((r) => r.id));
        for (const r of q.records) tasks.push({ appId: source.appId, tableId: source.tableId, tableName: tm.table.name, recordId: r.id, label: labels[r.id] || '(ohne Namen)', ...moment(r.values), done: true, canComplete: true });
      }, 'read');
    }

    const { focus } = await this.planningSettings();
    const blocks = Object.fromEntries(Object.entries((await this.planBlocks()).blocks).filter(([day]) => day >= today));
    const items = new Map((await this.resolveFocus([...days.flatMap((d) => focus[d] ?? []), ...Object.values(blocks).flat()], due)).map((x) => [x.recordId, x]));
    const known = <T extends PlanRef>(list: readonly T[]) => list.flatMap((r) => { const x = items.get(r.recordId); return x ? [{ ...r, label: x.label, tableName: x.tableName, done: x.done, canComplete: x.canComplete }] : []; });
    const plan = await this.dayPlanApp();
    const input = {
      today, events, tasks,
      focus: Object.fromEntries(days.map((d) => [d, known(focus[d] ?? [])])),
      blocks: Object.fromEntries(Object.entries(blocks).map(([d, list]) => [d, known(list)])),
      goals: Object.fromEntries(days.map((d) => [d, (plan && dayEntryOf(plan.days, d)?.goal) || ''])),
    };
    const groups = await this.groupsOf([...events, ...tasks.filter((t) => t.time), ...Object.values(input.blocks).flat()]);
    return {
      today,
      days: days.map((d) => skylineDay(d, input, groups)),
      sources: { calendars: calendar.sources.filter((s) => !isTaskTable(s)).length, tasks: dated.sources.length },
      cockpit: plan?.appId ?? null,
      truncated: calendar.truncated || dated.truncated,
    };
  }

  /** Gruppe je Eintrag (Kalender, Lebensbereich, Kategorie …); Einträge ohne Angabe fehlen. */
  private async groupsOf(refs: readonly PlanRef[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const tables = new Map<string, PlanRef[]>();
    for (const r of refs) tables.set(`${r.appId} ${r.tableId}`, [...(tables.get(`${r.appId} ${r.tableId}`) ?? []), r]);
    for (const list of tables.values()) {
      const model = await this.svc.model(list[0]!.appId);
      const tm = model.tables.get(list[0]!.tableId);
      const field = tm && groupField(tm.table);
      if (!tm || !field) continue;
      const target = field.type === 'reference' ? model.tables.get(tm.fields.get(field.id)?.relation?.to.tableId ?? '') : undefined;
      if (field.type === 'reference' && !target) continue;
      await this.ws.storage.transaction(async (tx) => {
        const values = await recordLabels(tx, tm, list.map((r) => r.recordId), undefined, field.id);
        const names = target && (await recordLabels(tx, target, Object.values(values).filter(Boolean)));
        for (const [id, v] of Object.entries(values)) {
          const name = (names ? names[v] : v)?.trim();
          if (name) out.set(id, name);
        }
      }, 'read');
    }
    return out;
  }

  // ================= Jahresplanung (ADR-0097) =================

  /** Gewählte Zielquellen (pro Gerät, Workspace-Einstellung `planning.goals`). */
  async goalSources(): Promise<GoalSource[]> {
    return readGoalSources(((await getWorkspaceSettings(this.ws)).planning as { goals?: unknown } | undefined)?.goals);
  }

  /** Tabellen mit Datumsfeld als Kandidaten für Ziele, mit Vorschlag; `likely` = Name klingt nach Zielen. */
  async goalCandidates(): Promise<GoalCandidate[]> {
    const out: GoalCandidate[] = [];
    for (const a of await this.listApps()) {
      const def = (await this.svc.model(a.id)).def;
      const tables: GoalCandidate['tables'] = [];
      for (const t of def.tables) {
        const suggestion = suggestGoalSource(a.id, t);
        if (!suggestion) continue;
        const pick = (ok: (f: FieldDef) => boolean) => t.fields.filter((f) => !f.archived && ok(f)).map((f) => ({ id: f.id, label: f.label }));
        tables.push({
          tableId: t.id,
          name: t.name,
          likely: looksLikeGoals(t),
          dateFields: pick((f) => f.type === 'date' || f.type === 'datetime'),
          progressFields: pick((f) => f.type === 'integer' || f.type === 'decimal' || f.type === 'percent'),
          doneFields: pick((f) => goalDoneValues(f).length > 0),
          suggestion,
        });
      }
      if (tables.length) out.push({ appId: a.id, name: a.name, tables });
    }
    return out;
  }

  /** Zielquellen ersetzen; jede wird gegen ihre Tabelle geprüft (planning.goal_*). */
  async setGoalSources(list: GoalSource[]): Promise<Result<GoalSource[]>> {
    const next = readGoalSources(list);
    for (const s of next) {
      const t = await this.tableDef(s.appId, s.tableId).catch(() => undefined);
      const bad = goalSourceProblem(s, t);
      if (bad) return err(forgeError(bad.code, bad.message));
    }
    await updateWorkspaceSettings(this.ws, { planning: { goals: next } });
    return ok(next);
  }

  /**
   * Ein Jahr planen: Ziele der Zielquellen mit Zieltermin im Jahr (nach Quartal, mit Fortschritt und Erreicht), offene Ziele
   * ohne Termin, und je Monat die Aufgaben der Aufgabenquellen (geplant / erledigt nach Fälligkeit). Nur lesen.
   */
  async planYear(year: number): Promise<Result<YearOverview>> {
    const y = Math.trunc(Number(year));
    if (!Number.isFinite(y) || y < 1900 || y > 2999) return err(forgeError('planning.range', 'Ungültiges Jahr'));
    const from = `${y}-01-01`, to = `${y}-12-31`;
    const apps = new Map((await this.listApps()).map((a) => [a.id, a.name]));
    const goals: YearGoal[] = [];
    const undated: YearGoal[] = [];
    const sources: YearOverview['sources'] = [];
    let truncated = false;
    for (const s of await this.goalSources()) {
      const appName = apps.get(s.appId);
      const tm = appName === undefined ? undefined : (await this.svc.model(s.appId)).tables.get(s.tableId);
      if (!tm || goalSourceProblem(s, tm.table)) continue;
      sources.push({ appId: s.appId, appName: appName!, tableId: s.tableId, tableName: tm.table.name });
      const date = tm.fields.get(s.dateFieldId)!;
      const type = date.field.type as 'date' | 'datetime';
      const prog = s.progressFieldId ? tm.fields.get(s.progressFieldId) : undefined;
      const doneField = s.doneFieldId ? tm.table.fields.find((f) => f.id === s.doneFieldId) : undefined;
      const doneVals = doneField ? goalDoneValues(doneField) : [];
      const inYear: Filter = { op: 'and', args: [{ op: 'gte', field: date.field.id, value: dayBound(from, type) }, { op: 'lt', field: date.field.id, value: dayBound(`${y + 1}-01-01`, type) }] };
      const noDate: Filter = { op: 'is_empty', field: date.field.id };
      await this.ws.storage.transaction(async (tx) => {
        for (const [where, target] of [[inYear, goals], [noDate, undated]] as const) {
          const q = await runQuery(tx, tm, { tableId: s.tableId, where, orderBy: [{ fieldId: date.field.id, dir: 'asc' }], limit: GOALS_PER_SOURCE });
          if (q.total > q.records.length) truncated = true;
          const labels = await recordLabels(tx, tm, q.records.map((r) => r.id));
          for (const r of q.records) {
            const v = doneField ? r.values[doneField.id] : undefined;
            const done = doneField ? doneVals.includes(v as true | string) : false;
            if (target === undated && done) continue;
            const day = dayOf(r.values[date.field.id], type);
            const progress = prog ? progressPercent(r.values[prog.field.id], prog.field.type, (prog.spec as { scale?: number }).scale ?? 0) : null;
            target.push({ appId: s.appId, appName: appName!, tableId: s.tableId, tableName: tm.table.name, recordId: r.id, label: labels[r.id] || '(ohne Namen)', day, quarter: day ? quarterOf(day) : null, progress: done && progress === null ? 100 : progress, done });
          }
        }
      }, 'read');
    }
    goals.sort((a, b) => (a.day! < b.day! ? -1 : a.day! > b.day! ? 1 : a.label.localeCompare(b.label, 'de')));
    // Aufgaben je Monat (nach Fälligkeit)
    const months: YearMonth[] = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, planned: 0, done: 0 }));
    const { due } = await this.nexusSettings();
    let taskSources = 0;
    for (const s of due) {
      if (!apps.has(s.appId)) continue;
      const tm = (await this.svc.model(s.appId)).tables.get(s.tableId);
      if (!tm || dueSourceProblem(s, tm.table)) continue;
      taskSources++;
      const dateField = tm.table.fields.find((f) => f.id === s.dateFieldId)!;
      const type = dateField.type as 'date' | 'datetime';
      const doneField = s.doneFieldId ? tm.table.fields.find((f) => f.id === s.doneFieldId) : undefined;
      const where: Filter = { op: 'and', args: [{ op: 'gte', field: dateField.id, value: dayBound(from, type) }, { op: 'lt', field: dateField.id, value: dayBound(`${y + 1}-01-01`, type) }] };
      await this.ws.storage.transaction(async (tx) => {
        const q = await runQuery(tx, tm, { tableId: s.tableId, where, limit: YEAR_TASKS_PER_SOURCE });
        if (q.total > q.records.length) truncated = true;
        for (const r of q.records) {
          const day = dayOf(r.values[dateField.id], type);
          if (!day || day < from || day > to) continue;
          const m = months[Number(day.slice(5, 7)) - 1]!;
          m.planned++;
          if (isDone(doneField, r.values[doneField?.id ?? ''])) m.done++;
        }
      }, 'read');
    }
    return ok({ year: y, today: this.today(), months, goals, undated, sources, taskSources, truncated });
  }

  // ================= Kalender über alle Apps (ADR-0089) =================

  /** Wirksame Kalenderquellen: eigene Wahl, sonst die Aufgabenquellen (`derived`). */
  async calendarSources(): Promise<{ sources: CalendarSource[]; derived: boolean }> {
    const s = await this.nexusSettings();
    return s.calendar ? { sources: s.calendar, derived: false } : { sources: calendarFromDue(s.due), derived: true };
  }

  /** Einträge aller Kalenderquellen, die den Zeitraum [from, to] berühren (höchstens 62 Tage). */
  async calendarEvents(from: string, to: string): Promise<Result<CalendarOverview>> {
    const bad = calendarRangeProblem(String(from ?? ''), String(to ?? ''));
    if (bad) return err(forgeError('calendar.range', bad));
    const settings = await this.nexusSettings();
    const { sources, derived } = await this.calendarSources();
    const apps = new Map((await this.listApps()).map((a) => [a.id, a.name]));
    const events: CalendarEvent[] = [];
    const used: CalendarSourceView[] = [];
    let truncated = false;
    for (const s of sources) {
      const appName = apps.get(s.appId);
      if (appName === undefined) continue;
      const tm = (await this.svc.model(s.appId)).tables.get(s.tableId);
      if (!tm || calendarSourceProblem(s, tm.table)) continue;
      const start = tm.table.fields.find((f) => f.id === s.startFieldId)!;
      const end = s.endFieldId ? tm.table.fields.find((f) => f.id === s.endFieldId) : undefined;
      const st = start.type as 'date' | 'datetime';
      const et = end?.type as 'date' | 'datetime' | undefined;
      // Erledigt-Feld, falls die Tabelle auch Aufgabenquelle ist
      const due = settings.due.find((d) => d.appId === s.appId && d.tableId === s.tableId);
      const doneField = due?.doneFieldId ? tm.table.fields.find((f) => f.id === due.doneFieldId) : undefined;
      used.push({ appId: s.appId, appName, tableId: s.tableId, tableName: tm.table.name });
      const beforeEnd: Filter = { op: 'lt', field: start.id, value: dayBound(shiftDay(to, 1), st) };
      const startsInside: Filter = { op: 'gte', field: start.id, value: dayBound(from, st) };
      const where: Filter = end
        ? { op: 'and', args: [beforeEnd, { op: 'or', args: [{ op: 'gte', field: end.id, value: dayBound(from, et!) }, startsInside] }] }
        : { op: 'and', args: [beforeEnd, startsInside] };
      await this.ws.storage.transaction(async (tx) => {
        const q = await runQuery(tx, tm, { tableId: s.tableId, where, orderBy: [{ fieldId: start.id, dir: 'asc' }], limit: CALENDAR_PER_SOURCE });
        if (q.total > q.records.length) truncated = true;
        const labels = await recordLabels(tx, tm, q.records.map((r) => r.id));
        for (const r of q.records) {
          const day = dayOf(r.values[start.id], st);
          if (!day) continue;
          const last = eventEnd(day, end ? dayOf(r.values[end.id], et!) : null);
          if (last < from || day > to) continue; // Zeitpunkte: genaue Zuordnung nach lokalem Tag
          // Beginn und Ende jeweils um Mitternacht = ganztägig (so kommen ganztägige Termine aus Apple Kalender, ADR-0106)
          const wholeDay = st === 'datetime' && et === 'datetime' && localTime(r.values[start.id]) === '00:00' && localTime(r.values[end!.id]) === '00:00';
          const time = st === 'datetime' && !wholeDay ? localTime(r.values[start.id]) : null;
          const endTime = et === 'datetime' && !wholeDay ? localTime(r.values[end!.id]) : null;
          events.push({ appId: s.appId, appName, tableId: s.tableId, tableName: tm.table.name, recordId: r.id, label: labels[r.id] || '(ohne Namen)', start: day, end: last, time, endTime, done: isDone(doneField, r.values[doneField?.id ?? '']) });
        }
      }, 'read');
    }
    events.sort((a, b) => (a.start !== b.start ? (a.start < b.start ? -1 : 1) : (a.time ?? '') !== (b.time ?? '') ? ((a.time ?? '') < (b.time ?? '') ? -1 : 1) : a.label.localeCompare(b.label, 'de')));
    return ok({ from, to, today: this.today(), derived, sources: used, events: events.slice(0, CALENDAR_LIMIT), truncated: truncated || events.length > CALENDAR_LIMIT });
  }

  // ================= Dokumente zentral (ADR-0090) =================

  /**
   * Alle Dateien aus Datei- und Bildfeldern aller Apps (ohne archivierte Tabellen und Felder, ohne Papierkorb).
   * Neueste Einträge zuerst; Suche in Dateiname und Titel, Filter nach Art und App. Nur lesen.
   */
  async documents(q: DocumentQuery = {}): Promise<Result<DocumentOverview>> {
    const bad = documentQueryProblem(q ?? {});
    if (bad) return err(forgeError(bad.code, bad.message));
    const text = String(q?.text ?? '').trim();
    const all: DocumentItem[] = [];
    const appCounts = new Map<string, { appId: string; appName: string; count: number }>();
    let truncated = false;
    for (const app of await this.listApps()) {
      const model = await this.svc.model(app.id);
      for (const tm of model.tables.values()) {
        if (tm.table.archived) continue;
        const fields = tm.table.fields.filter((f) => (f.type === 'file' || f.type === 'image') && !f.archived);
        if (!fields.length) continue;
        const where: Filter = { op: 'or', args: fields.map((f) => ({ op: 'is_not_empty', field: f.id })) };
        await this.ws.storage.transaction(async (tx) => {
          const r = await runQuery(tx, tm, { tableId: tm.table.id, where, limit: DOCS_PER_TABLE });
          if (r.total > r.records.length) truncated = true;
          const labels = await recordLabels(tx, tm, r.records.map((x) => x.id));
          for (const rec of r.records)
            for (const f of fields)
              for (const s of Array.isArray(rec.values[f.id]) ? (rec.values[f.id] as string[]) : []) {
                const ref = decodeFileRef(String(s));
                if (!ref) continue;
                all.push({
                  appId: app.id, appName: app.name, tableId: tm.table.id, tableName: tm.table.name, recordId: rec.id,
                  label: labels[rec.id] || '(ohne Namen)', fieldId: f.id, fieldLabel: f.label, ref: String(s),
                  name: ref.name, size: ref.size, mime: ref.mime, kind: docKind(ref.mime, ref.name), updatedAt: rec.updatedAt,
                });
              }
        }, 'read');
      }
    }
    const shas = new Map<string, number>();
    for (const d of all) shas.set(d.ref.split(':')[0]!, d.size);
    const kinds = Object.fromEntries(DOC_KINDS.map((k) => [k, 0])) as Record<DocKind, number>;
    const items: DocumentItem[] = [];
    for (const d of all) {
      if (!docMatches(text, d.name, d.label)) continue;
      if (!q?.appId || d.appId === q.appId) kinds[d.kind]++;
      const a = appCounts.get(d.appId) ?? { appId: d.appId, appName: d.appName, count: 0 };
      if (!q?.kind || d.kind === q.kind) a.count++;
      appCounts.set(d.appId, a);
      if ((q?.kind && d.kind !== q.kind) || (q?.appId && d.appId !== q.appId)) continue;
      items.push(d);
    }
    items.sort((a, b) => (a.updatedAt === b.updatedAt ? a.name.localeCompare(b.name, 'de') : a.updatedAt < b.updatedAt ? 1 : -1));
    return ok({
      items: items.slice(0, DOCS_LIMIT),
      total: items.length,
      files: shas.size,
      bytes: [...shas.values()].reduce((s, n) => s + n, 0),
      kinds,
      apps: [...appCounts.values()].sort((a, b) => a.appName.localeCompare(b.appName, 'de')),
      truncated: truncated || items.length > DOCS_LIMIT,
    });
  }

  // ================= HTML-Apps (Stufe K1, ADR-0035) =================

  async listHtmlApps(): Promise<HtmlAppSummary[]> {
    return this.ws.storage.transaction((tx) => listHtmlApps(tx), 'read');
  }

  /** Prüft und analysiert eine HTML-Datei (ohne zu speichern). */
  checkHtml(bytes: Uint8Array): Result<{ text: string; analysis: HtmlAnalysis }> {
    if (bytes.length > MAX_HTML_BYTES) return err(forgeError('html.too_large', `Die Datei ist größer als ${MAX_HTML_BYTES / 1024 / 1024} MB`));
    const text = htmlText(bytes);
    if (!looksLikeHtml(text)) return err(forgeError('html.invalid', 'Das ist keine HTML-Datei'));
    return ok({ text, analysis: analyzeHtml(text) });
  }

  /**
   * Begleitdateien in die HTML-Datei einbetten (Stufe K2a): Ergebnis als UTF-8 mit passender Zeichensatzangabe.
   * Ohne Begleitdateien bleibt die Datei unverändert (Originalbytes).
   */
  private withResources(bytes: Uint8Array, files: BundleFile[] | undefined, fileName?: string): Result<{ bytes: Uint8Array; inlined: string[]; missing: string[] }> {
    if (!files?.length) return ok({ bytes, inlined: [], missing: [] });
    if (files.reduce((n, f) => n + f.bytes.length, bytes.length) > MAX_HTML_BYTES * 2) return err(forgeError('html.too_large', 'Die Dateien sind zusammen zu groß'));
    const b = bundleHtml(htmlText(bytes), files, fileName);
    if (!b.inlined.length) return ok({ bytes, inlined: [], missing: b.missing });
    const html = b.html.replace(/(<meta[^>]+charset\s*=\s*["']?)[\w-]+/i, '$1utf-8');
    const out = new TextEncoder().encode(html);
    if (out.length > MAX_HTML_BYTES) return err(forgeError('html.too_large', `Mit den eingebetteten Dateien ist die HTML-App größer als ${MAX_HTML_BYTES / 1024 / 1024} MB`));
    return ok({ bytes: out, inlined: b.inlined, missing: b.missing });
  }

  /** Neue HTML-App aus einer Datei, optional mit Begleitdateien (nur Designer – sie bringt eigenen Code mit). */
  async importHtmlApp(input: { bytes: Uint8Array; fileName?: string; name?: string; files?: BundleFile[] }): Promise<Result<{ id: string; name: string; analysis: HtmlAnalysis; inlined: string[] }>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const first = this.checkHtml(input.bytes);
    if (!first.ok) return first;
    const w = this.withResources(input.bytes, input.files, input.fileName);
    if (!w.ok) return w;
    input = { ...input, bytes: w.value.bytes };
    const c = this.checkHtml(input.bytes);
    if (!c.ok) return c;
    const id = newId('htm', this.ws.random);
    const name = (input.name?.trim() || htmlAppName(c.value.analysis, input.fileName ?? null)).slice(0, 120);
    const r = await inWriteTransaction(this.ws, this.session.actor, (tx, ctx) =>
      insertHtmlApp(tx, ctx, { id, name, content: input.bytes, sha256: sha256HexBytes(input.bytes), fileName: input.fileName ?? null, analysis: c.value.analysis }),
    );
    return r.ok ? ok({ id, name, analysis: c.value.analysis, inlined: w.value.inlined }) : r;
  }

  // ================= Datenbrücke für HTML-Apps (Stufe K2b, ADR-0042) =================

  /** Freigaben ersetzen: welche CUONG-OS-Tabellen die HTML-App lesen bzw. schreiben darf (nur Designer). */
  async setHtmlGrants(id: string, grants: HtmlGrant[]): Promise<Result<HtmlGrant[]>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    if (!Array.isArray(grants) || grants.length > 100) return err(forgeError('bridge.invalid', 'Freigaben ungültig'));
    const apps = new Set((await this.listApps()).map((a) => a.id));
    const clean: HtmlGrant[] = [];
    for (const g of grants) {
      if (!g || typeof g.appId !== 'string' || typeof g.tableId !== 'string' || (g.mode !== 'read' && g.mode !== 'write')) return err(forgeError('bridge.invalid', 'Freigabe ungültig'));
      if (clean.some((c) => c.tableId === g.tableId)) return err(forgeError('bridge.invalid', 'Tabelle doppelt freigegeben'));
      if (!apps.has(g.appId) || !(await this.svc.model(g.appId)).def.tables.some((t) => t.id === g.tableId && !t.archived)) return err(forgeError('bridge.table_missing', 'Tabelle nicht gefunden'));
      clean.push({ appId: g.appId, tableId: g.tableId, mode: g.mode });
    }
    const r = await inWriteTransaction(this.ws, this.session.actor, (tx, ctx) => setHtmlGrants(tx, ctx, id, clean));
    if (!r.ok) return r;
    return r.value ? ok(clean) : err(forgeError('html.missing', 'HTML-App nicht gefunden'));
  }

  /**
   * Aufruf der Datenbrücke aus einer HTML-App. Fremde Eingabe: Form wird geprüft, Zugriff nur auf freigegebene Tabellen,
   * Schreiben nur mit Schreibfreigabe und nur über die normalen Commands (Transaktion, Journal, Rückgängig) –
   * als Akteur „html:<ID>“ mit Rolle „user“ (keine Strukturänderungen).
   */
  async htmlBridge(id: string, input: unknown): Promise<Result<unknown>> {
    const meta = await this.ws.storage.transaction(async (tx) => ({ grants: await htmlGrants(tx, id), embed: await htmlEmbed(tx, id), archived: await isHtmlAppArchived(tx, id) }), 'read');
    if (!meta.grants) return err(forgeError('html.missing', 'HTML-App nicht gefunden'));
    return this.bridgeCall(input, await this.effectiveHtmlGrants(meta.grants, meta.embed ?? null), { actor: `html:${id}`, readOnlyReason: meta.archived ? 'Die HTML-App ist abgelöst und darf nichts mehr ändern' : null, grantHint: 'in CUONG OS bei der HTML-App unter „Datenzugriff …“ freigeben' });
  }

  /**
   * Freigaben samt Einbettung (ADR-0102): Eine eingebettete HTML-App erreicht alle nicht archivierten Tabellen ihrer
   * App mit dem Recht der Einbettung – auch später angelegte. Eine ausdrückliche Schreibfreigabe bleibt bestehen.
   */
  private async effectiveHtmlGrants(grants: HtmlGrant[], embed: HtmlEmbed | null): Promise<HtmlGrant[]> {
    if (!embed || !(await this.listApps()).some((a) => a.id === embed.appId)) return grants;
    const out = [...grants];
    for (const t of (await this.svc.model(embed.appId)).def.tables.filter((x) => !x.archived)) {
      const i = out.findIndex((g) => g.tableId === t.id);
      if (i < 0) out.push({ appId: embed.appId, tableId: t.id, mode: embed.mode });
      else if (out[i]!.mode === 'read' && embed.mode === 'write') out[i] = { ...out[i]!, mode: 'write' };
    }
    return out;
  }

  /**
   * HTML-App als Reiter in eine CUONG-OS-App einbetten oder die Einbettung aufheben (ADR-0102, nur Designer).
   * Die Seite läuft weiter isoliert im Runner; Daten erreicht sie nur über window.forge.
   */
  async embedHtmlApp(id: string, input: { appId: string; label?: string | null; mode?: 'read' | 'write' } | null): Promise<Result<HtmlEmbed | null>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    let embed: HtmlEmbed | null = null;
    if (input !== null) {
      if (!input || typeof input.appId !== 'string') return err(forgeError('html.embed_invalid', 'Einbettung ungültig'));
      const mode = input.mode ?? 'write';
      if (mode !== 'read' && mode !== 'write') return err(forgeError('html.embed_invalid', 'Recht muss „read“ oder „write“ sein'));
      if (!(await this.listApps()).some((a) => a.id === input.appId)) return err(forgeError('app.missing', 'App nicht gefunden'));
      const label = typeof input.label === 'string' ? input.label.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
      embed = { appId: input.appId, label: label || null, mode };
    }
    const r = await inWriteTransaction(this.ws, this.session.actor, (tx, ctx) => setHtmlEmbed(tx, ctx, id, embed));
    if (!r.ok) return r;
    return r.value ? ok(embed) : err(forgeError('html.missing', 'HTML-App nicht gefunden'));
  }

  /** In eine App eingebettete HTML-Apps (Reiter, ADR-0102), nach Name sortiert; abgelöste nicht. */
  async embeddedHtmlApps(appId: string): Promise<HtmlAppSummary[]> {
    return (await this.listHtmlApps()).filter((h) => h.embed?.appId === appId && !h.archived);
  }

  // ================= Eigene REST-API über das lokale Relay (Stufe R2, ADR-0047) =================

  /** Einstellungen der REST-API: Relay-Adresse, Zugangsschlüssel, verbunden ja/nein, Freigaben je Tabelle. */
  async restApiSettings(): Promise<RestApiSettings> {
    const s = (await getWorkspaceSettings(this.ws)).restApi as { url?: unknown; token?: unknown; enabled?: unknown; grants?: unknown; appDrafts?: unknown } | undefined;
    const grants = Array.isArray(s?.grants) ? (s.grants as HtmlGrant[]).filter((g) => g && typeof g.appId === 'string' && typeof g.tableId === 'string' && (g.mode === 'read' || g.mode === 'write' || g.mode === 'propose')) : [];
    return { url: typeof s?.url === 'string' ? s.url : 'http://localhost:8787', token: typeof s?.token === 'string' ? s.token : '', enabled: s?.enabled === true, grants, ...(s?.appDrafts === true ? { appDrafts: true } : {}) };
  }

  /** Einstellungen der REST-API speichern (nur Designer): Adresse muss freigegeben sein, Schlüssel mindestens 16 Zeichen. */
  async setRestApiSettings(input: { url: string; token: string; enabled: boolean; grants: HtmlGrant[]; appDrafts?: boolean }): Promise<Result<RestApiSettings>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    let url: string;
    try {
      url = new URL(String(input.url)).origin;
    } catch {
      return err(forgeError('restapi.url', 'Adresse des Relays ungültig (z. B. http://localhost:8787)'));
    }
    if (!isAllowed(url, await this.networkAllow())) return err(forgeError('connection.not_allowed', `Die Adresse des Relays ist nicht freigegeben – unter „Netz-Freigaben“ ${url} hinzufügen`));
    const token = String(input.token ?? '').trim();
    if (input.enabled && token.length < 16) return err(forgeError('restapi.token', 'Bitte den Zugangsschlüssel aus dem Relay eintragen (mindestens 16 Zeichen)'));
    const apps = new Set((await this.listApps()).map((a) => a.id));
    const grants: HtmlGrant[] = [];
    for (const g of Array.isArray(input.grants) ? input.grants.slice(0, 100) : []) {
      if (!g || (g.mode !== 'read' && g.mode !== 'write' && g.mode !== 'propose') || grants.some((x) => x.tableId === g.tableId)) return err(forgeError('bridge.invalid', 'Freigabe ungültig'));
      if (!apps.has(g.appId) || !(await this.svc.model(g.appId)).def.tables.some((t) => t.id === g.tableId && !t.archived)) return err(forgeError('bridge.table_missing', 'Tabelle nicht gefunden'));
      grants.push({ appId: g.appId, tableId: g.tableId, mode: g.mode });
    }
    const value = { url, token, enabled: !!input.enabled, grants, ...(input.appDrafts === true ? { appDrafts: true } : {}) };
    await updateWorkspaceSettings(this.ws, { restApi: value });
    return ok(value);
  }

  /** Auftrag aus dem Relay ausführen – mit den Freigaben der REST-API, als Akteur „api:relay“. */
  async apiBridge(input: unknown): Promise<Result<unknown>> {
    const s = await this.restApiSettings();
    if (!s.enabled) return err(forgeError('bridge.not_granted', 'Die REST-API ist in CUONG OS ausgeschaltet'));
    const agent = agentName((input as { agent?: unknown } | null)?.agent);
    return this.bridgeCall(input, s.grants, { actor: `api:${agent}`, readOnlyReason: null, grantHint: 'in CUONG OS unter „Integrationen → REST-API“ freigeben', rest: true });
  }

  /**
   * Grundlage einer App-Ergänzung (MCP, ADR-0081): aktive Definition einer App, von der mindestens eine Tabelle für die
   * REST-API freigegeben ist – nur bei eingeschalteter Einstellung „KI darf neue Apps vorschlagen“.
   */
  async aiExtensionBase(appRef: string): Promise<Result<{ appId: string; definition: AppDefinition }>> {
    const s = await this.restApiSettings();
    if (!s.enabled) return err(forgeError('bridge.not_granted', 'Die REST-API ist in CUONG OS ausgeschaltet'));
    if (!s.appDrafts) return err(forgeError('proposal.app_drafts_off', 'Vorschläge für Apps sind nicht erlaubt – in CUONG OS unter „Integrationen → REST-API“ „KI darf neue Apps vorschlagen“ einschalten'));
    const shared = new Set(s.grants.map((g) => g.appId));
    const apps = (await this.listApps()).filter((a) => shared.has(a.id));
    const want = String(appRef ?? '').trim().toLowerCase();
    const app = apps.find((a) => a.id === appRef || a.key.toLowerCase() === want || a.name.toLowerCase() === want);
    if (!app) return err(forgeError('bridge.not_granted', `App „${String(appRef ?? '').slice(0, 60)}“ ist nicht freigegeben. Ergänzt werden können Apps mit freigegebener Tabelle: ${apps.map((a) => a.name).join(', ') || 'keine'}`));
    return ok({ appId: app.id, definition: (await this.svc.model(app.id)).def });
  }

  /**
   * Ergänzung einer bestehenden App als Vorschlag (MCP, ADR-0081): nur sichere Schritte (Neues, nichts geändert oder
   * gelöscht), veröffentlicht erst nach Freigabe durch einen Designer.
   */
  async proposeAiAppExtension(input: { appId: string; definition: unknown; agent?: string; reason?: string; summary?: unknown }): Promise<Result<{ proposal: AgentProposal }>> {
    const base = await this.aiExtensionBase(input.appId);
    if (!base.ok) return base;
    const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 2000) : '';
    if (!reason) return err(forgeError('bridge.invalid', 'Begründung fehlt'));
    let size: number;
    try {
      size = JSON.stringify(input.definition ?? null).length;
    } catch {
      return err(forgeError('publish.invalid', 'Definition lässt sich nicht lesen'));
    }
    if (size > MAX_APP_PROPOSAL_CHARS) return err(forgeError('proposal.too_large', 'Die App ist zu groß für einen Vorschlag'));
    const active = base.value.definition;
    const def = input.definition as AppDefinition;
    if (def?.app?.id !== active.app.id) return err(forgeError('publish.invalid', 'Der Entwurf gehört zu einer anderen App'));
    const plan = await planMigration(this.ws, active.app.id, def);
    if (!plan.ok) return plan;
    const p = plan.value.plan;
    if (p.errors.length) return err(forgeError('migration.blocked', p.errors[0]!.message));
    if (!p.steps.length) return err(forgeError('proposal.nothing_new', 'Der Entwurf enthält nichts Neues für diese App'));
    if (p.severity !== 'safe') return err(forgeError('proposal.not_additive', `Eine Ergänzung darf nur hinzufügen: ${p.steps.filter((x) => x.severity !== 'safe').map((x) => x.description).slice(0, 5).join('; ')}`));
    const pending = await this.listProposals({ pendingOnly: true });
    if (pending.length >= MAX_PENDING) return err(forgeError('proposal.too_many', `Es warten schon ${MAX_PENDING} Vorschläge auf Freigabe`));
    const proposal: AgentProposal = {
      id: this.ws.uuid.next(),
      createdAt: this.ws.nowIso(),
      agent: agentName(input.agent),
      appId: active.app.id,
      tableId: '',
      tableName: active.app.name,
      method: 'extend',
      definition: def,
      baseRevision: active.app.revision,
      summary: cleanAppSummary(input.summary),
      reason,
      status: 'pending',
    };
    await this.saveProposals([proposal, ...(await this.listProposals())]);
    return ok({ proposal });
  }

  /**
   * Neue App als Vorschlag (MCP, ADR-0080): geprüfte Definition aus einem KI-Entwurf, angelegt erst nach Freigabe durch
   * den Menschen. Nur bei eingeschalteter REST-API und Einstellung „KI darf neue Apps vorschlagen“.
   */
  async proposeAiApp(input: { definition: unknown; agent?: string; reason?: string; summary?: unknown }): Promise<Result<{ proposal: AgentProposal }>> {
    const s = await this.restApiSettings();
    if (!s.enabled) return err(forgeError('bridge.not_granted', 'Die REST-API ist in CUONG OS ausgeschaltet'));
    if (!s.appDrafts) return err(forgeError('proposal.app_drafts_off', 'Neue Apps als Vorschlag sind nicht erlaubt – in CUONG OS unter „Integrationen → REST-API“ „KI darf neue Apps vorschlagen“ einschalten'));
    const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 2000) : '';
    if (!reason) return err(forgeError('bridge.invalid', 'Begründung fehlt'));
    let size: number;
    try {
      size = JSON.stringify(input.definition ?? null).length;
    } catch {
      return err(forgeError('publish.invalid', 'Definition lässt sich nicht lesen'));
    }
    if (size > MAX_APP_PROPOSAL_CHARS) return err(forgeError('proposal.too_large', 'Die App ist zu groß für einen Vorschlag'));
    const report = validateDefinition(input.definition);
    if (!report.valid) return err(forgeError('publish.invalid', `Definition ungültig: ${report.issues.find((i) => i.severity === 'error')?.message ?? 'unbekannt'}`));
    const def = input.definition as AppDefinition;
    const taken = (await this.listApps()).find((a) => a.id === def.app.id || a.key === def.app.key);
    if (taken) return err(forgeError('publish.app_exists', `Es gibt schon eine App mit diesem Schlüssel („${taken.name}“)`));
    const pending = await this.listProposals({ pendingOnly: true });
    if (pending.length >= MAX_PENDING) return err(forgeError('proposal.too_many', `Es warten schon ${MAX_PENDING} Vorschläge auf Freigabe`));
    const proposal: AgentProposal = {
      id: this.ws.uuid.next(),
      createdAt: this.ws.nowIso(),
      agent: agentName(input.agent),
      appId: def.app.id,
      tableId: '',
      tableName: def.app.name,
      method: 'app',
      definition: def,
      summary: cleanAppSummary(input.summary),
      reason,
      status: 'pending',
    };
    await this.saveProposals([proposal, ...(await this.listProposals())]);
    return ok({ proposal });
  }

  // ================= Synchronisation zwischen Geräten (ADR-0013, ADR-0082) =================

  private async storedSync(): Promise<StoredSync> {
    return readStoredSync((await getWorkspaceSettings(this.ws)).sync);
  }

  private async saveSync(patch: Omit<Partial<StoredSync>, 'lastError'> & { lastError?: string | null }): Promise<void> {
    await updateWorkspaceSettings(this.ws, { sync: patch });
  }

  /** Einstellungen und Zustand der Synchronisation (der Schlüssel selbst wird nicht herausgegeben). */
  async syncSettings(): Promise<SyncSettingsView> {
    const s = await this.storedSync();
    return {
      url: s.url,
      space: s.space,
      enabled: s.enabled,
      runsAutomations: s.runsAutomations,
      hasToken: !!s.token,
      deviceId: this.ws.deviceId,
      cursor: s.cursor,
      ...(s.lastSyncAt ? { lastSyncAt: s.lastSyncAt } : {}),
      ...(s.lastError ? { lastError: s.lastError } : {}),
      counts: await syncCounts(this.ws),
    };
  }

  /**
   * Einstellungen speichern (nur Designer). Die Adresse muss unter den Netz-Freigaben stehen. Neue Adresse oder neuer Raum:
   * von vorn abrufen und alle eigenen Änderungen erneut hochladen (der Server erkennt Doppeltes).
   */
  async setSyncSettings(input: { url: string; space: string; token?: string; enabled: boolean; runsAutomations?: boolean }): Promise<Result<SyncSettingsView>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const url = normalizeSyncUrl(String(input?.url ?? ''));
    if (!url) return err(forgeError('sync.url', 'Adresse des Sync-Servers ungültig (z. B. http://localhost:8788)'));
    const space = String(input?.space ?? '').trim().toLowerCase();
    if (!SPACE_PATTERN.test(space)) return err(forgeError('sync.space', 'Raum: nur Kleinbuchstaben a–z, Ziffern und Bindestrich (z. B. „familie“)'));
    if (!isAllowed(url, await this.networkAllow())) return err(forgeError('connection.not_allowed', `Die Adresse ist nicht freigegeben – unter „Netz-Freigaben“ ${url} hinzufügen`));
    const prev = await this.storedSync();
    const given = String(input?.token ?? '').trim();
    if (given && given.length < 16) return err(forgeError('sync.token', 'Der Zugangsschlüssel ist zu kurz (der Server gibt ihn beim Start aus)'));
    const token = given || prev.token;
    if (input?.enabled && !token) return err(forgeError('sync.token', 'Zugangsschlüssel fehlt'));
    const moved = !!prev.url && (prev.url !== url || prev.space !== space);
    if (moved) await resetOutgoing(this.ws);
    // Erstes Einrichten: ein Gerät, das noch keine Apps hat, tritt einem bestehenden Raum bei – Automationen dort lassen
    const runsAutomations = typeof input?.runsAutomations === 'boolean' ? input.runsAutomations : prev.url ? prev.runsAutomations : (await this.listApps()).length > 0;
    await this.saveSync({ url, space, token, enabled: !!input?.enabled, runsAutomations, ...(moved || !prev.url ? { cursor: 0, cursorOp: '' } : {}), lastError: null });
    return ok(await this.syncSettings());
  }

  /** Ein Durchgang: eigene Änderungen hochladen, neue abholen und anwenden. Übernommene Änderungen lösen keine Automationen aus. */
  async syncNow(): Promise<Result<SyncReport>> {
    const s = await this.storedSync();
    if (!s.enabled || !s.url || !s.token || !s.space) return err(forgeError('sync.off', 'Synchronisation ist nicht eingerichtet oder ausgeschaltet'));
    const http = this.svc.options.http;
    if (!http) return err(forgeError('connection.unavailable', 'Netzzugriffe sind in dieser Umgebung nicht verfügbar'));
    if (!isAllowed(s.url, await this.networkAllow())) return err(forgeError('connection.not_allowed', `${s.url} ist nicht freigegeben – unter „Netz-Freigaben“ hinzufügen`));
    return this.svc.exclusiveSync(async () => {
      const snaps = this.svc.options.snapshots;
      const r = await runSync({
        ws: this.ws,
        http,
        ...(this.svc.options.blobs ? { blobs: this.svc.options.blobs } : {}),
        settings: s,
        hooks: snaps
          ? {
              storeSnapshot: async (bytes, plan) => (await snaps.put(bytes, { reason: `Vor Übernahme von Revision ${plan.toRevision} (Synchronisation)`, createdAt: this.ws.nowIso() })).ref,
              beforeAppDelete: async () => {
                await snaps.put(await this.ws.storage.snapshot(), { reason: 'Vor dem Löschen einer App (Synchronisation)', createdAt: this.ws.nowIso() });
              },
            }
          : {},
        saveCursor: (cursor, cursorOp) => this.saveSync({ cursor, cursorOp: cursorOp ?? '' }),
      });
      if (!r.ok) {
        await this.saveSync({ lastError: r.error.message });
        return r;
      }
      const { summary, ...report } = r.value;
      for (const appId of [...summary.definitionApps, ...summary.deletedApps]) this.svc.invalidate(appId);
      for (const txId of summary.txIds) await this.svc.emitTx(txId, 'sync');
      await this.saveSync({ lastSyncAt: report.at, lastError: null });
      return ok(report);
    });
  }

  /**
   * Bytes einer geprüften Datenbank für „Aus Datei öffnen …“ vorbereiten (ADR-0083): eigene Geräte-ID beim Öffnen,
   * Synchronisation aus. Die Datei selbst bleibt unverändert.
   */
  async prepareDatabaseCopy(sqlite: Uint8Array): Promise<{ bytes: Uint8Array; syncDetached: boolean }> {
    const temp = await this.svc.options.openTempStorage();
    try {
      await temp.restore(sqlite);
      const syncDetached = await temp.transaction((tx) => detachCopy(tx));
      return { bytes: await temp.snapshot(), syncDetached };
    } finally {
      await temp.close();
    }
  }

  /** Fakten für den Systemzustand (ADR-0083). */
  private async syncFacts(): Promise<SyncFacts> {
    const s = await this.storedSync();
    const c = await syncCounts(this.ws);
    return { enabled: s.enabled && !!s.url, lastSyncAt: s.lastSyncAt ?? null, lastError: s.lastError ?? null, outgoing: c.outgoing, pending: c.pending, conflicts: c.conflicts };
  }

  /** Offene Konflikte (neueste zuerst) mit lesbaren Namen. */
  async syncConflicts(): Promise<SyncConflictView[]> {
    const rows = await listSyncConflicts(this.ws);
    const out: SyncConflictView[] = [];
    for (const c of rows) {
      let appName: string | null = null;
      let tableName: string | null = null;
      let fieldLabel: string | null = null;
      if (c.appId) {
        try {
          const m = await this.svc.model(c.appId);
          appName = m.def.app.name;
          const tm = c.tableId ? m.tables.get(c.tableId) : undefined;
          tableName = tm?.table.name ?? null;
          fieldLabel = (c.fieldId && tm?.fields.get(c.fieldId)?.field.label) || null;
        } catch {
          /* App (noch) nicht vorhanden */
        }
      }
      out.push({ ...c, appName, tableName, fieldLabel });
    }
    return out;
  }

  /** Konflikt als erledigt markieren (ändert keine Daten). */
  async resolveSyncConflict(id: string): Promise<Result<true>> {
    if (!(await resolveConflictRow(this.ws, String(id ?? '')))) return err(forgeError('sync.conflict_missing', 'Konflikt nicht gefunden oder bereits erledigt'));
    return ok(true);
  }

  /**
   * „Diesen Wert übernehmen“ (ADR-0083): den unterlegenen Wert eines Feldkonflikts als gewöhnliche Änderung zurückschreiben –
   * mit Journal, Rückgängig und Synchronisation zu den anderen Geräten. Danach ist der Konflikt erledigt.
   */
  async adoptSyncConflict(id: string): Promise<Result<{ txId: string }>> {
    const c = (await listSyncConflicts(this.ws)).find((x) => x.id === String(id ?? ''));
    if (!c) return err(forgeError('sync.conflict_missing', 'Konflikt nicht gefunden oder bereits erledigt'));
    if (c.kind !== 'field' || !c.appId || !c.tableId || !c.recordId || !c.fieldId) return err(forgeError('sync.conflict_kind', 'Nur Feldkonflikte lassen sich übernehmen – Konflikte einer App-Definition im Studio lösen'));
    let tm: TableModel;
    try {
      tm = requireTable(await this.svc.model(c.appId), c.tableId);
    } catch {
      return err(forgeError('sync.conflict_gone', 'Die App oder Tabelle gibt es nicht mehr'));
    }
    const fm = tm.fields.get(c.fieldId);
    if (!fm) return err(forgeError('sync.conflict_gone', 'Das Feld gibt es nicht mehr'));
    const cur = await this.getRecord(c.appId, c.tableId, c.recordId);
    if (!cur) return err(forgeError('sync.conflict_gone', 'Der Eintrag ist gelöscht – erst aus dem Papierkorb wiederherstellen'));
    let value: CanonicalValue | null = null;
    if (c.lost !== null && c.lost !== undefined) {
      const conv = fieldType(fm.field.type).fromJson(c.lost, fm.spec);
      if (!conv.ok) return err(forgeError('sync.conflict_value', `Der Wert passt nicht mehr zum Feld „${fm.field.label}“: ${conv.error.message}`));
      value = conv.value;
    }
    const r = await this.execute({ type: 'record.update', appId: c.appId, tableId: c.tableId, recordId: c.recordId, patch: { [c.fieldId]: value }, expectedVersion: cur.version });
    if (!r.ok) return err(r.error);
    await resolveConflictRow(this.ws, c.id);
    return ok({ txId: r.txId });
  }

  // ================= Lokale KI über eine OpenAI-kompatible Schnittstelle (ADR-0076) =================

  /** Einstellungen der lokalen KI (LM Studio, Ollama …): Adresse, Modell, eingeschaltet. */
  async localAiSettings(): Promise<LocalAiSettings> {
    const s = (await getWorkspaceSettings(this.ws)).localAi as { url?: unknown; model?: unknown; enabled?: unknown } | undefined;
    const url = typeof s?.url === 'string' ? normalizeAiUrl(s.url) : null;
    return { url: url ?? LOCAL_AI_DEFAULT.url, model: typeof s?.model === 'string' ? s.model : '', enabled: s?.enabled === true };
  }

  /** Einstellungen speichern (nur Designer): Adresse muss unter den Netz-Freigaben stehen. */
  async setLocalAiSettings(input: { url: string; model: string; enabled: boolean }): Promise<Result<LocalAiSettings>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const url = normalizeAiUrl(String(input?.url ?? ''));
    if (!url) return err(forgeError('localai.url', 'Adresse ungültig (z. B. http://localhost:1234 für LM Studio)'));
    if (!isAllowed(url, await this.networkAllow())) return err(forgeError('connection.not_allowed', `Die Adresse ist nicht freigegeben – unter „Netz-Freigaben“ ${url} hinzufügen`));
    const model = String(input?.model ?? '').trim().slice(0, 200);
    const value: LocalAiSettings = { url, model, enabled: !!input?.enabled };
    await updateWorkspaceSettings(this.ws, { localAi: value });
    return ok(value);
  }

  /** Aufruf der lokalen KI über den HTTP-Port; Netzfehler mit Hinweis auf Server und CORS. */
  private async localAiRequest(req: { method: 'GET' | 'POST'; url: string; body?: string; timeoutMs: number }): Promise<Result<unknown>> {
    const http = this.svc.options.http;
    if (!http) return err(forgeError('connection.unavailable', 'Netzzugriffe sind in dieser Umgebung nicht verfügbar'));
    if (!isAllowed(req.url, await this.networkAllow())) return err(forgeError('connection.not_allowed', `${new URL(req.url).origin} ist nicht freigegeben – unter „Integrationen → Netz-Freigaben“ hinzufügen`));
    let res;
    try {
      res = await http.request({ method: req.method, url: req.url, headers: req.body !== undefined ? { 'content-type': 'application/json' } : {}, ...(req.body !== undefined ? { body: req.body } : {}), timeoutMs: req.timeoutMs });
    } catch (e) {
      const m = (e as Error)?.name === 'TimeoutError' ? 'Zeitüberschreitung' : (e as Error)?.message ?? String(e);
      return err(forgeError('localai.network', `Keine Antwort von ${new URL(req.url).origin} (${m}). Läuft der Server in LM Studio („Developer → Start Server“), und ist dort „Enable CORS“ eingeschaltet?`));
    }
    if (res.text.length > MAX_RESPONSE_BYTES) return err(forgeError('connection.too_large', 'Die Antwort ist zu groß'));
    if (res.status < 200 || res.status >= 300) return err(forgeError('localai.status', serverErrorMessage(res.status, res.text)));
    try {
      return ok(JSON.parse(res.text) as unknown);
    } catch {
      return err(forgeError('localai.format', `Die Antwort ist kein JSON (${res.contentType || 'ohne Typ'})`));
    }
  }

  // ================= Apple Kalender und Erinnerungen (ADR-0106) =================

  private async storedApple(): Promise<AppleSettings> {
    return readAppleSettings((await getWorkspaceSettings(this.ws)).apple);
  }

  /** Einstellungen, Verknüpfungen und letztes Ergebnis (der Schlüssel selbst wird nicht herausgegeben). */
  async appleSettings(): Promise<AppleSettingsView> {
    const { token, ...rest } = await this.storedApple();
    return { ...rest, url: rest.url || APPLE_DEFAULT_URL, hasToken: !!token };
  }

  async setAppleSettings(input: { url: string; token?: string; enabled: boolean }): Promise<Result<AppleSettingsView>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const url = normalizeSyncUrl(String(input?.url ?? ''));
    if (!url) return err(forgeError('apple.url', `Adresse ungültig (z. B. ${APPLE_DEFAULT_URL})`));
    if (!isAllowed(url, await this.networkAllow())) return err(forgeError('connection.not_allowed', `Die Adresse ist nicht freigegeben – unter „Netz-Freigaben“ ${url} hinzufügen`));
    const given = String(input?.token ?? '').trim();
    if (given && given.length < 16) return err(forgeError('apple.token', 'Der Zugangsschlüssel ist zu kurz (das Hilfsprogramm gibt ihn beim Start aus)'));
    const token = given || (await this.storedApple()).token;
    if (input?.enabled && !token) return err(forgeError('apple.token', 'Zugangsschlüssel fehlt'));
    await updateWorkspaceSettings(this.ws, { apple: { url, token, enabled: !!input?.enabled, lastError: null } });
    return ok(await this.appleSettings());
  }

  /** Aufruf des Hilfsprogramms auf dem Mac über den HTTP-Port; Fehlermeldungen in Klartext. */
  private async appleRequest(path: string, body?: unknown): Promise<Result<unknown>> {
    const s = await this.storedApple();
    if (!s.url || !s.token) return err(forgeError('apple.off', 'Adresse und Zugangsschlüssel des Hilfsprogramms fehlen'));
    const http = this.svc.options.http;
    if (!http) return err(forgeError('connection.unavailable', 'Netzzugriffe sind in dieser Umgebung nicht verfügbar'));
    if (!isAllowed(s.url, await this.networkAllow())) return err(forgeError('connection.not_allowed', `${s.url} ist nicht freigegeben – unter „Netz-Freigaben“ hinzufügen`));
    let res;
    try {
      res = await http.request({
        method: body === undefined ? 'GET' : 'POST', url: `${s.url}/apple/v1/${path}`,
        headers: { authorization: `Bearer ${s.token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }), timeoutMs: 160_000,
      });
    } catch {
      return err(forgeError('apple.network', `Keine Antwort von ${s.url}. Läuft das Hilfsprogramm auf dem Mac (node cuong-os-apple.mjs)?`));
    }
    if (res.text.length > MAX_RESPONSE_BYTES) return err(forgeError('connection.too_large', 'Die Antwort ist zu groß'));
    let json: unknown;
    try {
      json = JSON.parse(res.text);
    } catch {
      return err(forgeError('apple.format', 'Unter dieser Adresse antwortet nicht das Hilfsprogramm'));
    }
    if (res.status === 200) return ok(json);
    const e = ((json ?? {}) as { error?: { code?: unknown; message?: unknown } }).error;
    return err(forgeError(res.status === 401 ? 'apple.token' : `apple.${typeof e?.code === 'string' && /^[a-z_]{1,40}$/.test(e.code) ? e.code : 'status'}`, typeof e?.message === 'string' ? e.message.slice(0, 500) : `Das Hilfsprogramm meldet Fehler ${res.status}`));
  }

  /** Kalender und Erinnerungslisten auf dem Mac. */
  async appleLists(): Promise<Result<AppleLists>> {
    const r = await this.appleRequest('lists');
    return r.ok ? parseAppleLists(r.value) : r;
  }

  /**
   * Kalender oder Liste mit einer Tabelle verbinden. Ohne `tableId` entsteht (einmal) die App „Kalender & Erinnerungen“;
   * ihre Tabellen erscheinen danach unter Kalender, Aufgaben und Planung.
   */
  async connectApple(input: { kind: AppleKind; listId: string; tableId?: string; appId?: string; direction?: AppleDirection }): Promise<Result<AppleSettingsView>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const kind = APPLE_KINDS.find((k) => k === input?.kind) ?? 'event';
    const s = await this.storedApple();
    if (s.links.some((l) => l.kind === kind && l.listId === input.listId)) return err(forgeError('apple.linked', 'Ist schon verbunden'));
    if (s.links.length >= APPLE_MAX_LINKS) return err(forgeError('apple.limit', `Höchstens ${APPLE_MAX_LINKS} Verknüpfungen`));
    const lists = await this.appleLists();
    if (!lists.ok) return lists;
    const list = lists.value[kind].find((l) => l.id === input.listId);
    if (!list) return err(forgeError('apple.list_missing', 'Kalender, Liste oder Adressbuch gibt es nicht (mehr)'));
    let target: { appId: string; tableId: string; fields: AppleFields };
    if (input.tableId) {
      const t = await this.tableDef(String(input.appId ?? ''), input.tableId);
      const fields = t ? suggestAppleFields(kind, t) : null;
      if (!t || !fields) return err(forgeError('apple.target', 'Diese Tabelle passt nicht: Termine brauchen ein Datum, Erinnerungen ein Datum oder ein Erledigt-Feld, Kontakte ein Feld für Telefon oder E-Mail'));
      target = { appId: String(input.appId), tableId: t.id, fields };
    } else {
      if (kind === 'contact') {
        const own = await this.appleContactsApp(s.contactsAppId);
        if (!own.ok) return own;
        target = own.value;
      } else {
        const own = await this.appleApp(s.appId);
        if (!own.ok) return own;
        target = { appId: own.value.appId, ...own.value[kind] };
      }
    }
    const t = await this.tableDef(target.appId, target.tableId);
    const problem = appleFieldsProblem(kind, target.fields, t);
    if (problem) return err(forgeError('apple.target', problem));
    if (s.links.some((l) => l.tableId === target.tableId && l.kind !== kind)) return err(forgeError('apple.target', `„${t!.name}“ ist schon mit ${APPLE_KIND_DATIVE[s.links.find((l) => l.tableId === target.tableId)!.kind]} verbunden – sonst entstünde jeder Eintrag bei Apple doppelt`));
    if (!target.fields.list && s.links.some((l) => l.tableId === target.tableId)) return err(forgeError('apple.target', `„${t!.name}“ ist schon verbunden. Für mehrere Kalender oder Listen in einer Tabelle braucht sie ein Textfeld „${APPLE_LIST_LABEL[kind]}“.`));
    const direction: AppleDirection = !list.writable || input.direction === 'import' ? 'import' : input.direction === 'export' ? 'export' : 'both';
    const link: AppleLink = { id: this.ws.uuid.next(), kind, listId: list.id, listTitle: list.title, writable: list.writable, ...target, direction };
    await updateWorkspaceSettings(this.ws, { apple: { links: [...s.links, link], ...(input.tableId ? {} : { [kind === 'contact' ? 'contactsAppId' : 'appId']: target.appId }) } });
    return ok(await this.appleSettings());
  }

  /** App „Kalender & Erinnerungen“: vorhandene verwenden oder anlegen und in Kalender und Aufgaben aufnehmen. */
  private async appleApp(appId: string | undefined): Promise<Result<{ appId: string } & Record<'event' | 'reminder', { tableId: string; fields: AppleFields }>>> {
    if (appId && (await this.listApps()).some((a) => a.id === appId)) {
      const { def } = await this.svc.model(appId);
      const find = (kind: AppleKind, key: string) => {
        const t = def.tables.find((x) => x.key === key && !x.archived);
        const fields = t ? suggestAppleFields(kind, t) : null;
        return t && fields?.list ? { tableId: t.id, fields } : null;
      };
      const event = find('event', 'termine'), reminder = find('reminder', 'erinnerungen');
      if (event && reminder) return ok({ appId, event, reminder });
    }
    const made = appleAppDefinition(new Set((await this.listApps()).map((a) => a.key)), this.ws.random);
    const r = await this.installApp(made.definition, 'template');
    if (!r.ok) return r;
    const n = await this.nexusSettings();
    const { event, reminder } = made;
    const due = [...n.due, { appId: r.value, tableId: reminder.tableId, dateFieldId: reminder.fields.start!, doneFieldId: reminder.fields.done! }];
    // Ohne eigene Wahl zeigt der Kalender die Fällig-Quellen; die Termine kommen dazu
    const calendar = [...(n.calendar ?? calendarFromDue(n.due)), { appId: r.value, tableId: event.tableId, startFieldId: event.fields.start!, endFieldId: event.fields.end! }, { appId: r.value, tableId: reminder.tableId, startFieldId: reminder.fields.start! }];
    await this.updateNexusSettings({ due, calendar });
    return ok({ appId: r.value, event, reminder });
  }

  /** App „Kontakte“: vorhandene verwenden oder anlegen. */
  private async appleContactsApp(appId: string | undefined): Promise<Result<{ appId: string; tableId: string; fields: AppleFields }>> {
    const apps = await this.listApps();
    if (appId && apps.some((a) => a.id === appId)) {
      const t = (await this.svc.model(appId)).def.tables.find((x) => x.key === 'kontakte' && !x.archived);
      const fields = t ? suggestAppleFields('contact', t) : null;
      if (t && fields?.list) return ok({ appId, tableId: t.id, fields });
    }
    const made = appleContactsDefinition(new Set(apps.map((a) => a.key)), this.ws.random);
    const r = await this.installApp(made.definition, 'template');
    return r.ok ? ok({ appId: r.value, ...made.contact }) : r;
  }

  private async dropAppleLinks(match: (l: AppleLink) => boolean): Promise<number> {
    const s = await this.storedApple();
    const drop = s.links.filter(match);
    if (!drop.length) return 0;
    await updateWorkspaceSettings(this.ws, { apple: { links: s.links.filter((l) => !match(l)) } });
    await this.ws.storage.transaction(async (tx) => {
      for (const l of drop) await dropExternalLink(tx, l.id);
    }, 'write');
    return drop.length;
  }

  /** Verknüpfung trennen: Einträge bleiben auf beiden Seiten, nur die Zuordnung wird vergessen. */
  async disconnectApple(linkId: string): Promise<Result<AppleSettingsView>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    if (!(await this.dropAppleLinks((l) => l.id === linkId))) return err(forgeError('apple.link_missing', 'Verknüpfung nicht gefunden'));
    return ok(await this.appleSettings());
  }

  /** Ein Durchgang in beide Richtungen; `dryRun` zeigt nur, was geschähe. */
  async appleSync(opts: { dryRun?: boolean; confirmDeletes?: boolean } = {}): Promise<Result<AppleReport>> {
    const s = await this.storedApple();
    if (!opts.dryRun && !s.enabled) return err(forgeError('apple.off', 'Der Abgleich mit Apple ist ausgeschaltet'));
    if (!s.links.length) return err(forgeError('apple.no_links', 'Noch kein Kalender und keine Liste verbunden'));
    return this.svc.exclusiveApple(async () => {
      // Vorab prüfen, ob das Hilfsprogramm antwortet – sonst meldete jede Verknüpfung denselben Fehler
      const lists = await this.appleLists();
      if (!lists.ok) {
        if (!opts.dryRun) await updateWorkspaceSettings(this.ws, { apple: { lastError: lists.error.message } });
        return lists;
      }
      const actor = 'integration:apple';
      const value = await runAppleSync({
        ws: this.ws,
        actor,
        today: this.today(),
        model: (appId) => this.svc.model(appId),
        records: (model, tm) => this.allRecords(model, tm),
        request: (path, body) => this.appleRequest(path, body),
        prepare: (tm, values, mode) => {
          const out: Record<string, CanonicalValue | null> = {};
          for (const [id, v] of Object.entries(values)) {
            const m = tm.fields.get(id);
            if (!m) continue;
            const c = v === null ? ok(null) : m.module.fromJson(v, m.spec);
            if (!c.ok) return c;
            out[id] = c.value;
          }
          const full = mode === 'create' ? withDefaults(tm, out) : out;
          const issue = validateValues(tm, full, mode)[0];
          return issue ? err(forgeError('record.invalid', `${tm.fields.get(issue.fieldId)?.field.label ?? ''}: ${issue.message}`)) : ok(full);
        },
        remove: (tx, ctx, model, tm, id) => deleteWithReferences(tx, ctx, model, tm, id, new Set()),
        committed: (txId) => this.svc.emitTx(txId, 'integration'),
      }, s.links, opts);
      // json_patch führt Objekte zusammen: ein altes `confirmDeletes` ausdrücklich entfernen
      if (!opts.dryRun) await updateWorkspaceSettings(this.ws, { apple: { lastReport: { ...value, confirmDeletes: value.confirmDeletes ?? null }, lastError: null } });
      return ok(value);
    });
  }

  /** Modelle, die der Server anbietet (`GET /v1/models`); optional mit einer noch nicht gespeicherten Adresse. */
  async localAiModels(url?: string): Promise<Result<string[]>> {
    const origin = url === undefined ? (await this.localAiSettings()).url : normalizeAiUrl(url);
    if (!origin) return err(forgeError('localai.url', 'Adresse ungültig (z. B. http://localhost:1234 für LM Studio)'));
    const r = await this.localAiRequest({ method: 'GET', url: modelsUrl(origin), timeoutMs: 10_000 });
    return r.ok ? parseModels(r.value) : r;
  }

  /**
   * Text an die lokale KI senden und die Antwort zurückgeben. Nur wenn eingeschaltet; ohne festgelegtes Modell gilt das erste
   * gemeldete. Es wird nichts gespeichert – die Antwort geht an den Rückweg (ADR-0069) oder wird nur angezeigt.
   */
  async localAiChat(prompt: string): Promise<Result<LocalAiAnswer>> {
    const s = await this.localAiSettings();
    if (!s.enabled) return err(forgeError('localai.disabled', 'Die lokale KI ist ausgeschaltet – unter „Integrationen → Lokale KI“ einschalten'));
    const text = String(prompt ?? '');
    if (!text.trim()) return err(forgeError('localai.empty_prompt', 'Es gibt nichts zu senden'));
    if (text.length > 4_000_000) return err(forgeError('localai.too_large', 'Der Text ist zu lang für die lokale KI'));
    let model = s.model;
    if (!model) {
      const m = await this.localAiModels();
      if (!m.ok) return m;
      if (!m.value.length) return err(forgeError('localai.no_model', 'In LM Studio ist kein Modell geladen – bitte ein Modell laden oder unter „Lokale KI“ eines eintragen'));
      model = m.value[0]!;
    }
    const r = await this.localAiRequest({ method: 'POST', url: chatUrl(s.url), body: chatRequestBody(model, text), timeoutMs: LOCAL_AI_TIMEOUT_MS });
    return r.ok ? parseChatResponse(r.value, model) : r;
  }

  // ================= KI-Assistent mit Quellen (ADR-0091) =================

  /**
   * Schritt 1: passende Einträge zur Frage suchen (Volltextsuche je Suchbegriff über die gewählten Apps), höchstens acht.
   * Nur lesen; es geht nichts an die KI. Der Anwender sieht und wählt, was gesendet wird.
   */
  async assistantSources(question: string, appIds?: string[]): Promise<Result<{ terms: string[]; sources: AssistantSource[] }>> {
    const bad = assistantQuestionProblem(question);
    if (bad) return err(forgeError(bad.code, bad.message));
    const terms = assistantTerms(question);
    const scope = Array.isArray(appIds) && appIds.length ? new Set(appIds.map(String)) : null;
    const apps = (await this.listApps()).filter((a) => !scope || scope.has(a.id));
    const hits: { key: string; appId: string; tableId: string; recordId: string; term: number; rank: number }[] = [];
    for (const a of apps)
      for (const [i, t] of terms.entries())
        for (const h of await this.search(a.id, t, 5)) hits.push({ key: `${a.id}:${h.tableId}:${h.recordId}`, appId: a.id, tableId: h.tableId, recordId: h.recordId, term: i, rank: h.rank });
    hits.sort((x, y) => x.rank - y.rank);
    const names = new Map(apps.map((a) => [a.id, a.name]));
    const sources: AssistantSource[] = [];
    for (const h of rankHits(hits)) {
      const src = await this.assistantSource(sources.length + 1, h.appId, names.get(h.appId) ?? h.appId, h.tableId, h.recordId);
      if (src) sources.push(src);
    }
    return ok({ terms, sources });
  }

  /** Eine Quelle frisch aus der Datenbank: Titel und Felder als „Feld: Wert“ (ohne archivierte Felder), gekürzt. */
  private async assistantSource(n: number, appId: string, appName: string, tableId: string, recordId: string): Promise<AssistantSource | null> {
    const model = await this.svc.model(appId);
    const tm = model.tables.get(tableId);
    if (!tm || tm.table.archived) return null;
    return this.ws.storage.transaction(async (tx) => {
      const r0 = await getRecord(tx, tm, recordId);
      if (!r0 || r0.deletedAt) return null;
      const r = (await computeFormulas(tx, model, tm, [r0], this.today()))[0]!;
      const labels: Record<string, Record<string, string>> = {};
      for (const f of tm.table.fields.filter((x) => x.type === 'reference' && !x.archived)) {
        const rel = [...model.relations.values()].find((x) => x.from.tableId === tableId && x.from.fieldId === f.id);
        const target = rel ? model.tables.get(rel.to.tableId) : undefined;
        const v = r.values[f.id];
        const ids = typeof v === 'string' ? [v] : Array.isArray(v) ? (v as string[]) : [];
        if (target && ids.length) labels[f.id] = await recordLabels(tx, target, ids);
      }
      const lines: string[] = [];
      for (const f of tm.table.fields) {
        if (f.archived || f.id === tm.table.primaryFieldId) continue;
        const text = displayValue(f, r, labels).replace(/\s+/g, ' ').trim();
        if (text) lines.push(`${f.label}: ${text}`);
      }
      const title = (await recordLabels(tx, tm, [recordId]))[recordId] || '(ohne Namen)';
      return { n, appId, appName, tableId, tableName: tm.table.name, recordId, title, text: clipSource(lines.join('\n')) };
    }, 'read');
  }

  /**
   * Schritt 2: Frage mit den gewählten Quellen an die lokale KI senden. Die Quellen werden neu gelesen (nicht vom Aufrufer
   * übernommen), nummeriert und mit dem Auftrag gesendet; die Antwort wird in Text und Quellenverweise zerlegt. Nichts wird gespeichert
   * oder geändert.
   */
  async askAssistant(question: string, picks: { appId: string; tableId: string; recordId: string }[]): Promise<Result<AssistantAnswer>> {
    const bad = assistantQuestionProblem(question);
    if (bad) return err(forgeError(bad.code, bad.message));
    const list = Array.isArray(picks) ? picks : [];
    if (list.length > ASSISTANT_MAX_SOURCES) return err(forgeError('assistant.too_many', `Höchstens ${ASSISTANT_MAX_SOURCES} Quellen je Frage`));
    const names = new Map((await this.listApps()).map((a) => [a.id, a.name]));
    const sources: AssistantSource[] = [];
    const seen = new Set<string>();
    for (const p of list) {
      const key = `${p?.appId}:${p?.tableId}:${p?.recordId}`;
      const appName = names.get(String(p?.appId));
      if (seen.has(key) || appName === undefined) continue;
      seen.add(key);
      const src = await this.assistantSource(sources.length + 1, String(p.appId), appName, String(p.tableId), String(p.recordId));
      if (src) sources.push(src);
    }
    if (!sources.length) return err(forgeError('assistant.no_sources', 'Keine Quelle gewählt – ohne Quellen kann die KI nichts belegen'));
    const prompt = buildAssistantPrompt(question, sources, this.today());
    const r = await this.localAiChat(prompt);
    if (!r.ok) return r;
    const { parts, cited, unknown } = parseCitedAnswer(r.value.text, sources.length);
    return ok({ text: r.value.text, model: r.value.model, truncated: r.value.truncated, parts, cited, unknown, sources, promptChars: prompt.length });
  }

  // ================= Agenten-API: Vorschläge mit Freigabe (ADR-0060) =================

  /** Vorschläge von Agenten, neueste zuerst; optional nur offene. */
  async listProposals(opts: { pendingOnly?: boolean } = {}): Promise<AgentProposal[]> {
    const s = await getWorkspaceSettings(this.ws);
    const all = Array.isArray(s.agentProposals) ? (s.agentProposals as AgentProposal[]) : [];
    return opts.pendingOnly ? all.filter((p) => p.status === 'pending') : all;
  }

  private async saveProposals(list: AgentProposal[]): Promise<void> {
    const pending = list.filter((p) => p.status === 'pending');
    const decided = list.filter((p) => p.status !== 'pending').slice(0, KEEP_DECIDED);
    const keep = new Set([...pending, ...decided]);
    await updateWorkspaceSettings(this.ws, { agentProposals: list.filter((p) => keep.has(p)) });
  }

  /**
   * Vorschlag freigeben oder ablehnen (der Mensch in CUONG OS). Freigeben führt die Änderung als normalen Command aus –
   * Prüfung, Journal mit Akteur „api:<agent>“, Rückgängig über die zurückgegebene Transaktion.
   */
  async decideProposal(id: string, decision: 'approve' | 'reject', note?: string): Promise<Result<AgentProposal>> {
    const list = await this.listProposals();
    const p = list.find((x) => x.id === id);
    if (!p) return err(forgeError('proposal.not_found', 'Vorschlag nicht gefunden'));
    if (p.status !== 'pending') return err(forgeError('proposal.decided', 'Über diesen Vorschlag wurde schon entschieden'));
    const decidedAt = this.ws.nowIso();
    let next: AgentProposal;
    if (decision === 'reject') next = { ...p, status: 'rejected', decidedAt, ...(note?.trim() ? { message: note.trim().slice(0, 500) } : {}) };
    else {
      const r = await this.executeProposal(p);
      next = r.ok ? { ...p, status: 'approved', decidedAt, ...(r.value.txId ? { txId: r.value.txId } : {}), ...(r.value.resultId ? { resultId: r.value.resultId } : {}) } : { ...p, status: 'failed', decidedAt, message: r.error.message, code: r.error.code };
    }
    await this.saveProposals(list.map((x) => (x.id === id ? next : x)));
    return ok(next);
  }

  private async executeProposal(p: AgentProposal): Promise<Result<{ txId?: string; resultId?: string }>> {
    if (p.method === 'app') {
      // Neue App (ADR-0080): nur Designer, als Akteur der Agent; kein Rückgängig – die App lässt sich wieder löschen
      const deny = this.requireDesigner();
      if (deny) return err(deny);
      const txId = newTxId(this.ws);
      const r = await createApp(this.ws, p.definition, { actor: `api:${p.agent}`, source: 'ai', txId });
      if (!r.ok) return r;
      this.svc.invalidate(r.value.model.def.app.id);
      await this.svc.emitTx(txId, this.session.origin);
      return ok({ resultId: r.value.model.def.app.id });
    }
    if (p.method === 'extend') {
      // Ergänzung (ADR-0081): nur Designer, nur wenn die App seit dem Vorschlag unverändert ist und kein Studio-Entwurf offen ist
      const deny = this.requireDesigner();
      if (deny) return err(deny);
      let active: AppDefinition;
      try {
        active = (await this.svc.model(p.appId)).def;
      } catch {
        return err(forgeError('proposal.app_missing', 'Die App gibt es nicht mehr'));
      }
      if (active.app.revision !== p.baseRevision) return err(forgeError('proposal.app_changed', 'Die App wurde seit dem Vorschlag geändert – die KI soll die Ergänzung neu vorschlagen'));
      if (await loadDraft(this.ws, p.appId)) return err(forgeError('proposal.studio_draft', 'Für die App ist im Studio ein Entwurf offen – erst veröffentlichen oder verwerfen'));
      const plan = await planMigration(this.ws, p.appId, p.definition);
      if (!plan.ok) return plan;
      if (plan.value.plan.severity !== 'safe') return err(forgeError('proposal.not_additive', 'Die Ergänzung würde Vorhandenes ändern'));
      const txId = newTxId(this.ws);
      const r = await applyMigration(this.ws, p.appId, p.definition, { actor: `api:${p.agent}`, confirmedSteps: [], expectedDefinitionHash: plan.value.plan.definitionHash, source: 'ai', txId, ...this.migrationSnapshot() });
      if (!r.ok) return r;
      this.svc.invalidate(p.appId);
      await this.svc.emitTx(txId, this.session.origin);
      return ok({ resultId: p.appId });
    }
    let model: AppModel;
    try {
      model = await this.svc.model(p.appId);
    } catch {
      return err(forgeError('proposal.app_missing', 'Die App gibt es nicht mehr'));
    }
    const t = model.def.tables.find((x) => x.id === p.tableId && !x.archived);
    if (!t) return err(forgeError('proposal.table_missing', 'Die Tabelle gibt es nicht mehr'));
    const actor = this.svc.session({ actor: `api:${p.agent}`, role: 'user', origin: 'integration' });
    const failed = (r: Extract<CommandResult, { ok: false }>) => err(forgeError(r.error.code, r.fieldIssues?.length ? `${r.error.message}: ${r.fieldIssues.map((i) => i.message).join('; ')}` : r.error.message));
    if (p.method === 'remove') {
      const r = await actor.execute({ type: 'record.delete', appId: p.appId, tableId: t.id, recordId: p.recordId! });
      return r.ok ? ok({ txId: r.txId }) : failed(r);
    }
    const values = fromBridgeValues(t, p.values ?? {});
    if (!values.ok) return values;
    if (p.method === 'create') {
      const r = await actor.execute({ type: 'record.create', appId: p.appId, tableId: t.id, values: values.value });
      return r.ok ? ok({ txId: r.txId, resultId: r.record!.id }) : failed(r);
    }
    // Ändern auf den aktuellen Stand: Der Mensch hat den Vorschlag gegen die aktuellen Werte geprüft
    const cur = await actor.getRecord(p.appId, t.id, p.recordId!);
    if (!cur) return err(forgeError('record.not_found', 'Der Eintrag existiert nicht mehr'));
    const r = await actor.execute({ type: 'record.update', appId: p.appId, tableId: t.id, recordId: cur.id, patch: values.value, expectedVersion: cur.version });
    return r.ok ? ok({ txId: r.txId }) : failed(r);
  }

  /** Vorschlag aufnehmen (Tabelle mit Freigabe „Vorschläge“): Werte vorab prüfen, damit Agenten Fehler sofort sehen. */
  private async propose(g: HtmlGrant, t: TableDef, call: BridgeCall, agent: string): Promise<Result<{ proposal: AgentProposal }>> {
    const pending = await this.listProposals({ pendingOnly: true });
    if (pending.length >= MAX_PENDING) return err(forgeError('proposal.too_many', `Es warten schon ${MAX_PENDING} Vorschläge auf Freigabe`));
    const tm = requireTable(await this.svc.model(g.appId), t.id);
    let recordLabel: string | undefined;
    if (call.method !== 'create') {
      const cur = await this.getRecord(g.appId, t.id, call.id!);
      if (!cur) return err(forgeError('record.not_found', 'Eintrag nicht gefunden'));
      recordLabel = (await this.ws.storage.transaction((tx) => recordLabels(tx, tm, [cur.id]), 'read'))[cur.id] ?? '';
    }
    if (call.method !== 'remove') {
      const values = fromBridgeValues(t, call.values!);
      if (!values.ok) return values;
      const issues = validateValues(tm, call.method === 'create' ? withDefaults(tm, values.value as FieldValues) : (values.value as FieldValues), call.method === 'create' ? 'create' : 'update');
      if (issues.length) return err(forgeError('record.invalid', `Bitte Werte prüfen: ${issues.map((i) => `${tm.fields.get(i.fieldId)?.field.label ?? i.fieldId}: ${i.message}`).join('; ')}`));
    }
    const proposal: AgentProposal = {
      id: this.ws.uuid.next(),
      createdAt: this.ws.nowIso(),
      agent,
      appId: g.appId,
      tableId: t.id,
      tableName: t.name,
      method: call.method as AgentProposal['method'],
      ...(call.id ? { recordId: call.id } : {}),
      ...(recordLabel !== undefined ? { recordLabel } : {}),
      ...(call.values ? { values: call.values } : {}),
      ...(call.reason?.trim() ? { reason: call.reason.trim() } : {}),
      status: 'pending',
    };
    await this.saveProposals([proposal, ...(await this.listProposals())]);
    return ok({ proposal });
  }

  /**
   * Gemeinsame Ausführung der Datenbrücke (HTML-Apps, REST-API): fremde Eingabe prüfen, nur freigegebene Tabellen,
   * Schreiben nur mit Schreibfreigabe und über die normalen Commands (Rolle „user“, Journal, Rückgängig).
   */
  private async bridgeCall(input: unknown, grants: HtmlGrant[], who: { actor: string; readOnlyReason: string | null; grantHint: string; rest?: boolean }): Promise<Result<unknown>> {
    const parsed = parseBridgeCall(input);
    if (!parsed.ok) return parsed;
    const call = parsed.value;
    // Agenten-API (ADR-0060): Beschreibung, Suche und Vorschläge gibt es nur über die REST-API
    if (!who.rest && ['describe', 'search', 'proposals', 'proposal'].includes(call.method)) return err(forgeError('bridge.invalid', 'Unbekannte Methode'));
    if (call.method === 'proposals' || call.method === 'proposal') {
      const agent = agentName(call.agent);
      const mine = (await this.listProposals()).filter((p) => p.agent === agent);
      if (call.method === 'proposals') return ok(mine.slice(0, 100).map(publicProposal));
      const p = mine.find((x) => x.id === call.id);
      return p ? ok(publicProposal(p)) : err(forgeError('record.not_found', 'Vorschlag nicht gefunden'));
    }
    const meta = { grants };
    const granted: { g: HtmlGrant; t: TableDef }[] = [];
    const apps = new Set((await this.listApps()).map((a) => a.id));
    for (const g of meta.grants) {
      if (!apps.has(g.appId)) continue;
      const t = (await this.svc.model(g.appId)).def.tables.find((x) => x.id === g.tableId && !x.archived);
      if (t) granted.push({ g, t });
    }
    if (call.method === 'tables') return ok(granted.map(({ g, t }) => ({ key: t.key, name: t.name, mode: g.mode, fields: bridgeFields(t) })));
    if (call.method === 'describe') return ok(buildOpenApi(granted.map(({ g, t }) => ({ key: t.key, name: t.name, mode: g.mode as ApiGrantMode, fields: bridgeFields(t) })), { title: 'CUONG OS – REST-API', version: this.svc.options.forgeVersion }));
    if (call.method === 'search') {
      const text = call.options?.search?.trim() ?? '';
      if (!text) return err(forgeError('bridge.invalid', 'Suchbegriff fehlt (?q=…)'));
      const limit = Math.min(call.options?.limit ?? 5, 50);
      const reader = this.svc.session({ actor: who.actor, role: 'user', origin: 'integration' });
      const out: { table: string; name: string; total: number; records: BridgeRecord[] }[] = [];
      for (const { g, t } of granted) {
        const res = await reader.query(g.appId, { tableId: t.id, search: text, limit });
        if (res.total) out.push({ table: t.key, name: t.name, total: res.total, records: res.records.map((r) => toBridgeRecord(t, r)) });
      }
      return ok(out);
    }
    const wanted = call.table!.toLowerCase();
    const hit = granted.find(({ t }) => t.id === call.table || t.key.toLowerCase() === wanted || t.name.toLowerCase() === wanted);
    if (!hit) return err(forgeError('bridge.not_granted', `Kein Zugriff auf „${call.table!.slice(0, 60)}“ – ${who.grantHint}`));
    const { g, t } = hit;
    const writes = call.method === 'create' || call.method === 'update' || call.method === 'remove';
    // Vorschlag statt Ausführung: Freigabe „Vorschläge“ oder ausdrücklich verlangt (MCP, ADR-0079)
    if (writes && who.rest && (g.mode === 'propose' || (call.propose && g.mode === 'write'))) return this.propose(g, t, call, agentName(call.agent));
    if (writes && g.mode !== 'write') return err(forgeError('bridge.read_only', `„${t.name}“ ist nur zum Lesen freigegeben`));
    if (writes && who.readOnlyReason) return err(forgeError('html.archived', who.readOnlyReason));
    const bridge = this.svc.session({ actor: who.actor, role: 'user', origin: 'integration' });
    const failed = (r: Extract<CommandResult, { ok: false }>) => err(forgeError(r.error.code, r.fieldIssues?.length ? `${r.error.message}: ${r.fieldIssues.map((i) => i.message).join('; ')}` : r.error.message));
    try {
      switch (call.method) {
        case 'list': {
          const o = call.options ?? {};
          const conds: Filter[] = [];
          for (const [k, v] of Object.entries(o.filter ?? {})) {
            const f = findBridgeField(t, k);
            if (!f) return err(forgeError('bridge.field', `Unbekanntes Feld „${k.slice(0, 60)}“ in „${t.name}“`));
            const c = fromBridgeValue(f, v);
            if (!c.ok) return c;
            conds.push(c.value === null ? { op: 'is_empty', field: f.id } : { op: 'eq', field: f.id, value: fieldType(f.type).toJson(c.value, f as unknown as FieldSpec) });
          }
          const res = await bridge.query(g.appId, {
            tableId: t.id,
            limit: Math.min(o.limit ?? 100, BRIDGE_MAX_LIMIT),
            ...(o.offset ? { offset: o.offset } : {}),
            ...(o.search ? { search: o.search } : {}),
            ...(conds.length ? { where: conds.length === 1 ? conds[0]! : { op: 'and', args: conds } } : {}),
          });
          return ok({ total: res.total, records: res.records.map((r) => toBridgeRecord(t, r)) });
        }
        case 'get': {
          const r = await bridge.getRecord(g.appId, t.id, call.id!);
          return ok(r && !r.deletedAt ? toBridgeRecord(t, r) : null);
        }
        case 'create': {
          const values = fromBridgeValues(t, call.values!);
          if (!values.ok) return values;
          const r = await bridge.execute({ type: 'record.create', appId: g.appId, tableId: t.id, values: values.value });
          return r.ok ? ok(toBridgeRecord(t, (await bridge.getRecord(g.appId, t.id, r.record!.id)) ?? r.record!)) : failed(r);
        }
        case 'update': {
          const patch = fromBridgeValues(t, call.values!);
          if (!patch.ok) return patch;
          const cur = await bridge.getRecord(g.appId, t.id, call.id!);
          if (!cur || cur.deletedAt) return err(forgeError('record.not_found', 'Eintrag nicht gefunden'));
          const r = await bridge.execute({ type: 'record.update', appId: g.appId, tableId: t.id, recordId: cur.id, patch: patch.value, expectedVersion: call.options?.version ?? cur.version });
          return r.ok ? ok(toBridgeRecord(t, (await bridge.getRecord(g.appId, t.id, cur.id)) ?? cur)) : failed(r);
        }
        case 'remove': {
          const r = await bridge.execute({ type: 'record.delete', appId: g.appId, tableId: t.id, recordId: call.id! });
          return r.ok ? ok(true) : failed(r);
        }
      }
    } catch (e) {
      return err(forgeError((e as { code?: string }).code ?? 'bridge.failed', (e as Error).message ?? String(e)));
    }
    return err(forgeError('bridge.invalid', 'Unbekannte Methode'));
  }

  /**
   * Fehlende Begleitdateien ergänzen (Stufe K2a): bettet sie in die aktuelle Fassung ein und legt eine neue Fassung an.
   * Ohne passende Verweise entsteht keine neue Fassung.
   */
  async addHtmlResources(id: string, files: BundleFile[]): Promise<Result<{ version: number | null; inlined: string[]; missing: string[] }>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const cur = await this.ws.storage.transaction((tx) => loadHtmlContent(tx, id), 'read');
    if (!cur) return err(forgeError('html.missing', 'HTML-App nicht gefunden'));
    const w = this.withResources(cur.content, files, cur.fileName ?? undefined);
    if (!w.ok) return w;
    if (!w.value.inlined.length) return ok({ version: null, inlined: [], missing: w.value.missing });
    const r = await this.updateHtmlApp(id, { bytes: w.value.bytes, ...(cur.fileName ? { fileName: cur.fileName } : {}) });
    return r.ok ? ok({ version: r.value.version, inlined: w.value.inlined, missing: w.value.missing }) : r;
  }

  /** Neue Fassung einer HTML-App; der gespeicherte Zustand bleibt erhalten. */
  async updateHtmlApp(id: string, input: { bytes: Uint8Array; fileName?: string }): Promise<Result<{ version: number; analysis: HtmlAnalysis }>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const c = this.checkHtml(input.bytes);
    if (!c.ok) return c;
    const r = await inWriteTransaction(this.ws, this.session.actor, (tx, ctx) => addHtmlVersion(tx, ctx, id, { content: input.bytes, sha256: sha256HexBytes(input.bytes), fileName: input.fileName ?? null, analysis: c.value.analysis }));
    if (!r.ok) return r;
    return r.value === null ? err(forgeError('html.missing', 'HTML-App nicht gefunden')) : ok({ version: r.value, analysis: c.value.analysis });
  }

  /** Frühere Fassung wieder aktiv machen (als neue Fassung, die Historie bleibt). */
  async restoreHtmlVersion(id: string, version: number): Promise<Result<{ version: number }>> {
    const old = await this.ws.storage.transaction((tx) => loadHtmlContent(tx, id, version), 'read');
    if (!old) return err(forgeError('html.missing', 'Fassung nicht gefunden'));
    const r = await this.updateHtmlApp(id, { bytes: old.content, ...(old.fileName ? { fileName: old.fileName } : {}) });
    return r.ok ? ok({ version: r.value.version }) : r;
  }

  async htmlVersions(id: string): Promise<HtmlVersionInfo[]> {
    return this.ws.storage.transaction((tx) => htmlVersions(tx, id), 'read');
  }

  /** Inhalt (Text) und gespeicherter Zustand zum Starten im Runner. */
  async openHtmlApp(id: string, version?: number): Promise<{ id: string; name: string; version: number; html: string; state: Record<string, string> } | null> {
    return this.ws.storage.transaction(async (tx) => {
      const c = await loadHtmlContent(tx, id, version);
      if (!c) return null;
      return { id, name: c.name, version: c.version, html: htmlText(c.content), state: await loadHtmlState(tx, id) };
    }, 'read');
  }

  /** Rohdatei (zum Herunterladen). */
  async htmlFile(id: string, version?: number): Promise<{ bytes: Uint8Array; fileName: string } | null> {
    const c = await this.ws.storage.transaction((tx) => loadHtmlContent(tx, id, version), 'read');
    return c ? { bytes: c.content, fileName: c.fileName ?? `${c.name.replace(/[^\p{L}\p{N} ._-]+/gu, '_').trim() || 'html-app'}.html` } : null;
  }

  /** Zustand speichern (Ersatz-localStorage); prüft Form und Speichergrenze. */
  async saveHtmlState(id: string, input: unknown): Promise<Result<{ bytes: number }>> {
    const diff = parseStateDiff(input);
    if (!diff) return err(forgeError('html.state', 'Ungültige Zustandsänderung'));
    const r = await inWriteTransaction(this.ws, this.session.actor, async (tx, ctx) => {
      if (await isHtmlAppArchived(tx, id)) fail(forgeError('html.archived', 'Diese HTML-App wurde abgelöst – Änderungen werden nicht mehr gespeichert'));
      if (!(await applyHtmlState(tx, ctx, id, diff))) fail(forgeError('html.missing', 'HTML-App nicht gefunden'));
      const bytes = await htmlStateBytes(tx, id);
      if (bytes > MAX_HTML_STATE_BYTES) fail(forgeError('html.quota', `Gespeicherter Zustand größer als ${MAX_HTML_STATE_BYTES / 1024 / 1024} MB`));
      return bytes;
    });
    return r.ok ? ok({ bytes: r.value }) : r;
  }

  /** Kann die HTML-App in eine CUONG-OS-App umgewandelt werden? Vorschau mit Tabellen, Einträgen und Hinweisen (Stufe K1b). */
  /**
   * Vorschau der Umwandlung: Studio-3.0-Module über ihre Register (K1b), sonst allgemein über Formulare/Tabellen der laufenden
   * Seite (`structure`, vom Runner – unvertraut, wird geprüft) und gespeicherte JSON-Listen (K1c).
   */
  async htmlConversionPreview(id: string, structure?: unknown): Promise<Result<ConversionPreview>> {
    const app = await this.openHtmlApp(id);
    if (!app) return err(forgeError('html.missing', 'HTML-App nicht gefunden'));
    const parsed = parseStudio3Schemas(app.html);
    if (parsed && !('error' in parsed)) {
      const { report } = studio3Template(parsed.schemas, app.name, studio3Data(app.state, parsed.schemas));
      return ok({ kind: 'studio3', name: app.name, report, candidates: [] });
    }
    const cands = findCandidates(parseStructure(structure), app.state);
    if (!cands.length) return err(forgeError('html.not_convertible', 'Keine Formulare, Tabellen oder gespeicherten Datenlisten gefunden, aus denen sich Tabellen ableiten lassen.'));
    const { report } = genericTemplate(cands.filter((c) => c.suggested), app.name, true);
    return ok({
      kind: 'generic',
      name: app.name,
      report,
      candidates: cands.map((c) => ({ id: c.id, name: c.name, origin: c.origin, suggested: c.suggested, records: c.rows.length, fields: c.fields.map((f) => ({ label: f.label, type: f.type })) })),
    });
  }

  /**
   * Umwandeln und ablösen (Stufe K1b, ADR-0036): CUONG-OS-App aus den Registern anlegen, gespeicherte Daten übernehmen
   * (geprüft, in einer Transaktion), danach die HTML-App als abgelöst markieren. Schlägt die Datenübernahme fehl,
   * bleibt die HTML-App aktiv und die neue App leer.
   */
  async convertHtmlApp(id: string, opts: { name?: string; withData?: boolean; archive?: boolean; structure?: unknown; include?: string[] } = {}): Promise<Result<{ appId: string; records: number; report: ConversionReport; dataError?: string; archived: boolean }>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const app = await this.openHtmlApp(id);
    if (!app) return err(forgeError('html.missing', 'HTML-App nicht gefunden'));
    const name = (opts.name?.trim() || app.name).slice(0, 120);
    const parsed = parseStudio3Schemas(app.html);
    let built: { template: AppTemplate; report: ConversionReport };
    if (parsed && !('error' in parsed)) built = studio3Template(parsed.schemas, name, opts.withData === false ? null : studio3Data(app.state, parsed.schemas));
    else {
      const cands = findCandidates(parseStructure(opts.structure), app.state);
      const chosen = opts.include ? cands.filter((c) => opts.include!.includes(c.id)) : cands.filter((c) => c.suggested);
      if (!chosen.length) return err(forgeError('html.not_convertible', 'Bitte mindestens eine Tabelle auswählen'));
      built = genericTemplate(chosen, name, opts.withData !== false);
    }
    const { template, report } = built;
    if (report.records > MAX_CONVERTED_RECORDS) return err(forgeError('html.too_many', `Mehr als ${MAX_CONVERTED_RECORDS} Einträge – bitte melden`));
    const apps = await this.listApps();
    const inst = instantiateTemplate(template, { name, takenKeys: new Set(apps.map((a) => a.key)), takenNames: new Set(apps.map((a) => a.name)), random: this.ws.random, nowIso: this.ws.nowIso() });
    const installed = await this.installApp(inst.definition, 'import');
    if (!installed.ok) return installed;
    const appId = installed.value;
    let records = 0;
    if (Object.keys(inst.sampleData).length) {
      const model = await this.svc.model(appId);
      const txId = newTxId(this.ws);
      const r = await inWriteTransaction(this.ws, this.session.actor, (tx, ctx) => importSample(tx, ctx, model, inst.sampleData), undefined, { txId });
      if (!r.ok) return ok({ appId, records: 0, report, dataError: r.error.message, archived: false });
      records = r.value;
      await this.svc.emitTx(txId, this.session.origin);
    }
    let archived = false;
    if (opts.archive !== false) {
      const a = await inWriteTransaction(this.ws, this.session.actor, (tx, ctx) => setHtmlAppArchived(tx, ctx, id, true, appId));
      archived = a.ok && a.value;
    }
    return ok({ appId, records, report, archived });
  }

  /** Abgelöste HTML-App wieder aktivieren (z. B. wenn die Umwandlung nicht passt). */
  async unarchiveHtmlApp(id: string): Promise<Result<true>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const r = await inWriteTransaction(this.ws, this.session.actor, (tx, ctx) => setHtmlAppArchived(tx, ctx, id, false));
    if (!r.ok) return r;
    return r.value ? ok(true) : err(forgeError('html.missing', 'HTML-App nicht gefunden'));
  }

  async renameHtmlApp(id: string, name: string): Promise<Result<true>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const n = name.replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!n) return err(forgeError('html.name', 'Bitte einen Namen angeben'));
    const r = await inWriteTransaction(this.ws, this.session.actor, (tx, ctx) => renameHtmlAppRow(tx, ctx, id, n));
    if (!r.ok) return r;
    return r.value ? ok(true) : err(forgeError('html.missing', 'HTML-App nicht gefunden'));
  }

  async deleteHtmlApp(id: string): Promise<Result<true>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const r = await inWriteTransaction(this.ws, this.session.actor, (tx, ctx) => deleteHtmlAppRow(tx, ctx, id));
    if (!r.ok) return r;
    return r.value ? ok(true) : err(forgeError('html.missing', 'HTML-App nicht gefunden'));
  }

  // ================= Zeitstrahl (Stufe G2, ADR-0031) =================

  /** Was wurde wann angelegt, geändert, gelöscht, veröffentlicht – über alle Apps oder eine App, neueste zuerst. */
  async timeline(q: TimelineQuery = {}): Promise<{ items: TimelineItem[]; next: number | null }> {
    const apps = await this.listApps();
    const models = await Promise.all(apps.map((a) => this.svc.model(a.id)));
    return this.ws.storage.transaction((tx) => buildTimeline(tx, models, q), 'read');
  }

  /** Verlauf eines Eintrags mit Werten vorher/nachher (auch im Papierkorb). */
  async recordHistory(appId: string, tableId: string, recordId: string): Promise<RecordHistory> {
    const model = await this.svc.model(appId);
    const tm = requireTable(model, tableId);
    return this.ws.storage.transaction((tx) => buildRecordHistory(tx, model, tm, recordId), 'read');
  }

  // ================= Wissensgraph (Stufe G3, ADR-0032) =================

  /** Einträge und ihre Verbindungen (Wiki-Verweise, Verknüpfungen) mit fertigem Layout. */
  async mindGraph(q: MindQuery = {}): Promise<MindGraph> {
    const apps = await this.listApps();
    const models = await Promise.all(apps.map((a) => this.svc.model(a.id)));
    return this.ws.storage.transaction((tx) => buildMindGraph(tx, models, q), 'read');
  }

  /** Volltextsuche über alle Apps (Treffer mit App-ID, nach Rang). */
  async searchAll(text: string, limitPerTable = 5): Promise<(SearchHit & { appId: string })[]> {
    const out: (SearchHit & { appId: string })[] = [];
    for (const a of await this.listApps()) for (const h of await this.search(a.id, text, limitPerTable)) out.push({ ...h, appId: a.id });
    return out.sort((x, y) => x.rank - y.rank).slice(0, 50);
  }

  // ================= Suche (Stufe E1) =================

  /** App-weite Volltextsuche mit Rangfolge und Auszug (ADR-0025). */
  async search(appId: string, text: string, limitPerTable = 10): Promise<SearchHit[]> {
    const model = await this.svc.model(appId);
    return this.ws.storage.transaction((tx) => searchApp(tx, model, text, limitPerTable), 'read');
  }

  // ================= Dashboards (Stufe D) =================

  /**
   * Werte aller Widgets eines Dashboards der aktiven Revision – in einer Lesetransaktion (konsistenter Stand).
   * Jedes Widget liefert Daten ODER einen Fehler; ein fehlerhaftes Widget blockiert die anderen nicht.
   */
  async dashboardData(appId: string, dashboardId: string, opts: WidgetOptions & { selections?: DashboardSelections } = {}): Promise<Result<{ dashboardId: string; today: string; widgets: WidgetOutcome[] }>> {
    const model = await this.svc.model(appId);
    const d = model.def.dashboards?.find((x) => x.id === dashboardId);
    if (!d) return err(forgeError('dashboard.missing', 'Dashboard nicht gefunden'));
    // „Heute“ in der Anzeigezeitzone über die injizierte Uhr (deterministisch in Tests)
    const today = localToday(this.ws.clock.nowMs(), opts.zoneOffsetMinutes ?? 0);
    const widgets = await this.ws.storage.transaction(async (tx) => {
      const out: WidgetOutcome[] = [];
      for (const w of d.widgets) {
        const filtered = withResolvedDates(applyDashboardFilters(model, d, w, opts.selections ?? {}, today, opts.zoneOffsetMinutes ?? 0), today);
        out.push(await outcome(w.id, () => computeWidget(tx, model, filtered, opts)));
      }
      return out;
    }, 'read');
    return ok({ dashboardId, today, widgets });
  }

  /** Vorschau eines (noch nicht veröffentlichten) Widgets gegen die Daten der aktiven Revision – für den Designer. */
  async widgetPreview(appId: string, widget: WidgetDef, opts: WidgetOptions = {}): Promise<WidgetOutcome> {
    const model = await this.svc.model(appId);
    const today = localToday(this.ws.clock.nowMs(), opts.zoneOffsetMinutes ?? 0);
    return this.ws.storage.transaction((tx) => outcome(widget.id, () => computeWidget(tx, model, withResolvedDates(widget, today), opts)), 'read');
  }

  /** Datensätze, die über eine Beziehung auf `recordId` verweisen (Rückwärtsanzeige). */
  async related(appId: string, relationId: string, recordId: string): Promise<{ tableId: string; records: { id: string; label: string }[] }> {
    const model = await this.svc.model(appId);
    const rel = model.relations.get(relationId);
    if (!rel) return { tableId: '', records: [] };
    const from = requireTable(model, rel.from.tableId);
    const res = await this.ws.storage.transaction(async (tx) => {
      const r = await runQuery(tx, from, { tableId: from.table.id, where: rel.kind === 'many_to_many' ? { op: 'has_any', field: rel.from.fieldId, value: [recordId] } : { op: 'eq', field: rel.from.fieldId, value: recordId }, limit: 1000, orderBy: [{ fieldId: from.table.primaryFieldId, dir: 'asc' }] });
      const labels = await recordLabels(tx, from, r.records.map((x) => x.id));
      return r.records.map((x) => ({ id: x.id, label: labels[x.id] ?? '' }));
    }, 'read');
    return { tableId: from.table.id, records: res };
  }

  // ================= Wiki (Stufe G1, ADR-0030) =================

  /** Markdown-Felder einer Tabelle (Langtext mit Format „markdown“). Verweise [[Titel]] zielen auf das Hauptfeld derselben Tabelle. */
  private wikiFields(tm: TableModel): string[] {
    return tm.table.fields.filter((f) => f.type === 'long_text' && f.options?.format === 'markdown' && !f.archived).map((f) => f.id);
  }

  /** Alle nicht archivierten Tabellen aller Apps als Verweisziele (ADR-0094) samt Modellen. */
  private async linkTables(): Promise<{ tables: LinkTable[]; models: Map<string, AppModel> }> {
    const tables: LinkTable[] = [];
    const models = new Map<string, AppModel>();
    for (const app of await this.listApps()) {
      let model: AppModel;
      try {
        model = await this.svc.model(app.id);
      } catch {
        continue;
      }
      models.set(app.id, model);
      for (const t of model.def.tables) if (!t.archived) tables.push({ appId: app.id, appName: model.def.app.name, tableId: t.id, tableName: t.name });
    }
    return { tables, models };
  }

  /** Eintrag mit genau diesem Titel im Hauptfeld; bei gleichen Titeln der älteste (stabile Reihenfolge der IDs, UUIDv7). */
  private async findByTitle(tx: SqlTx, tm: TableModel, title: string): Promise<{ id: string; label: string } | null> {
    const key = normalizeTitle(title);
    if (!key) return null;
    let ids: string[];
    try {
      ids = (await runQuery(tx, tm, { tableId: tm.table.id, where: { op: 'contains', field: tm.table.primaryFieldId, value: key }, limit: 50 })).records.map((r) => r.id);
    } catch {
      return null; // Hauptfeld ohne Textsuche (z. B. Zahl) → keine Auflösung
    }
    const labels = await recordLabels(tx, tm, ids);
    const hit = ids.filter((id) => normalizeTitle(labels[id] ?? '') === key).sort()[0];
    return hit ? { id: hit, label: labels[hit]! } : null;
  }

  /** Ein Ziel über seine Kandidaten auflösen (ADR-0094): erst Tabelle bzw. App/Tabelle aus dem Präfix, dann dieselbe Tabelle. */
  private async resolveLink(tx: SqlTx, target: string, from: { appId: string; tableId: string }, ctx: { tables: LinkTable[]; models: Map<string, AppModel> }): Promise<WikiTarget | null> {
    for (const c of linkCandidates(target, from, ctx.tables)) {
      const model = ctx.models.get(c.appId);
      const tm = model?.tables.get(c.tableId);
      if (!tm || tm.table.archived) continue;
      const hit = await this.findByTitle(tx, tm, c.title);
      if (hit) return { appId: c.appId, tableId: c.tableId, ...hit };
    }
    return null;
  }

  /**
   * Löst Verweisziele auf (Vergleich ohne Groß/klein und Leerraum). Ergebnis je Vergleichsform; fehlende Ziele fehlen.
   * [[Titel]] sucht in derselben Tabelle (ADR-0030), [[Tabelle/Titel]] und [[App/Tabelle/Titel]] in anderen (ADR-0094).
   */
  async wikiResolve(appId: string, tableId: string, titles: readonly string[]): Promise<Record<string, WikiTarget>> {
    const wanted = [...new Set(titles.map(normalizeTitle).filter(Boolean))].slice(0, 500);
    const out: Record<string, WikiTarget> = {};
    if (!wanted.length) return out;
    const ctx = await this.linkTables();
    await this.ws.storage.transaction(async (tx) => {
      for (const key of wanted) {
        const hit = await this.resolveLink(tx, key, { appId, tableId }, ctx);
        if (hit) out[key] = hit;
      }
    }, 'read');
    return out;
  }

  /**
   * Wohin zeigt ein (fehlendes) Ziel? Der erste Kandidat (ADR-0094): Tabelle aus dem Präfix oder dieselbe Tabelle. `place` nennt
   * Tabelle bzw. „App › Tabelle“, wenn es nicht dieselbe ist (für „anlegen“ und Meldungen).
   */
  async wikiLinkPlace(appId: string, tableId: string, target: string): Promise<{ appId: string; tableId: string; title: string; place?: string }> {
    const { tables } = await this.linkTables();
    const c = linkCandidates(target, { appId, tableId }, tables)[0]!;
    const t = tables.find((x) => x.appId === c.appId && x.tableId === c.tableId);
    if (!t || (c.appId === appId && c.tableId === tableId)) return c;
    return { ...c, place: c.appId === appId ? t.tableName : `${t.appName} › ${t.tableName}` };
  }

  /** Einträge aller Apps, deren Markdown-Felder auf `title` in der Tabelle `tableId` verweisen, mit den passenden Präfixen. */
  private async wikiReferrers(appId: string, tableId: string, title: string): Promise<{ appId: string; tm: TableModel; rec: RecordData; prefixes: string[] }[]> {
    const { tables, models } = await this.linkTables();
    const to = tables.find((t) => t.appId === appId && t.tableId === tableId);
    if (!to || !normalizeTitle(title)) return [];
    const out: { appId: string; tm: TableModel; rec: RecordData; prefixes: string[] }[] = [];
    for (const [aid, model] of models) {
      for (const tm of model.tables.values()) {
        if (tm.table.archived) continue;
        const fields = this.wikiFields(tm);
        if (!fields.length) continue;
        const from = { appId: aid, tableId: tm.table.id };
        const leaves = fields.map((f) => ({ op: 'contains' as const, field: f, value: title.trim() }));
        // LIKE vergleicht nur ASCII ohne Groß/klein; die genaue Prüfung folgt über den Parser
        const r = await this.ws.storage.transaction((tx) => runQuery(tx, tm, { tableId: tm.table.id, where: leaves.length === 1 ? leaves[0]! : { op: 'or', args: leaves }, limit: 2000 }), 'read');
        for (const rec of r.records) {
          if (fields.some((f) => typeof rec.values[f] === 'string' && extractWikiLinks(rec.values[f] as string).some((w) => linkPointsTo(w, from, to, title)))) out.push({ appId: aid, tm, rec, prefixes: linkPrefixes(from, to) });
        }
      }
    }
    return out;
  }

  /** Rückverweise: Einträge aller Apps, die auf diesen Eintrag verweisen (über seinen aktuellen Titel). */
  async wikiBacklinks(appId: string, tableId: string, recordId: string): Promise<WikiBacklink[]> {
    const tm = requireTable(await this.svc.model(appId), tableId);
    const label = (await this.ws.storage.transaction((tx) => recordLabels(tx, tm, [recordId]), 'read'))[recordId];
    if (!label) return [];
    const refs = (await this.wikiReferrers(appId, tableId, label)).filter((r) => r.rec.id !== recordId);
    const out: WikiBacklink[] = [];
    for (const r of refs) {
      const l = (await this.ws.storage.transaction((tx) => recordLabels(tx, r.tm, [r.rec.id]), 'read'))[r.rec.id] ?? '';
      const model = await this.svc.model(r.appId);
      out.push({ appId: r.appId, tableId: r.tm.table.id, id: r.rec.id, label: l, ...(r.tm.table.id === tableId && r.appId === appId ? {} : { place: r.appId === appId ? r.tm.table.name : `${model.def.app.name} › ${r.tm.table.name}` }) });
    }
    return out.sort((a, b) => (a.place ?? '').localeCompare(b.place ?? '', 'de') || a.label.localeCompare(b.label, 'de'));
  }

  /** Wie viele Einträge verweisen auf `title`? (Vorschau vor dem Mitändern beim Umbenennen.) */
  async wikiReferrerCount(appId: string, tableId: string, title: string): Promise<number> {
    return (await this.wikiReferrers(appId, tableId, title)).length;
  }

  /**
   * Verweise nach dem Umbenennen mitändern – auch [[Tabelle/Titel]] und [[App/Tabelle/Titel]] in anderen Tabellen und Apps.
   * Jede Seite wird über einen eigenen Command geändert (Journal, Rückgängig je Seite); Versionskonflikte werden gezählt, nicht
   * überschrieben.
   */
  async wikiRelink(appId: string, tableId: string, oldTitle: string, newTitle: string): Promise<{ updated: number; conflicts: number; txIds: string[] }> {
    let updated = 0;
    let conflicts = 0;
    const txIds: string[] = [];
    if (normalizeTitle(oldTitle) === normalizeTitle(newTitle) && oldTitle.trim() === newTitle.trim()) return { updated, conflicts, txIds };
    for (const ref of await this.wikiReferrers(appId, tableId, oldTitle)) {
      const patch: Record<string, string> = {};
      for (const f of this.wikiFields(ref.tm)) {
        const v = ref.rec.values[f];
        if (typeof v !== 'string') continue;
        let text = v;
        for (const p of ref.prefixes) text = renameWikiLinks(text, p + oldTitle, p + newTitle.trim()).text;
        if (text !== v) patch[f] = text;
      }
      if (!Object.keys(patch).length) continue;
      const res = await this.execute({ type: 'record.update', appId: ref.appId, tableId: ref.tm.table.id, recordId: ref.rec.id, patch, expectedVersion: ref.rec.version });
      if (res.ok) {
        updated++;
        txIds.push(res.txId);
      } else conflicts++;
    }
    return { updated, conflicts, txIds };
  }

  /**
   * Ungültige Verweise (ADR-0094): alle [[…]] in Markdown-Feldern aller Apps, deren Ziel es nicht gibt. Je Tabelle höchstens
   * WIKI_SCAN_ROWS Einträge (zuletzt geänderte zuerst), insgesamt höchstens WIKI_BROKEN_LIMIT Treffer.
   */
  async wikiBrokenLinks(): Promise<WikiBrokenReport> {
    const ctx = await this.linkTables();
    const links: WikiBrokenLink[] = [];
    let scanned = 0;
    let truncated = false;
    const known = new Map<string, boolean>();
    for (const [aid, model] of ctx.models) {
      for (const tm of model.tables.values()) {
        if (tm.table.archived || truncated) continue;
        const fields = this.wikiFields(tm);
        if (!fields.length) continue;
        const from = { appId: aid, tableId: tm.table.id };
        await this.ws.storage.transaction(async (tx) => {
          const res = await runQuery(tx, tm, { tableId: tm.table.id, limit: WIKI_SCAN_ROWS });
          if (res.records.length >= WIKI_SCAN_ROWS) truncated = true;
          const broken: { rec: RecordData; target: string }[] = [];
          for (const rec of res.records) {
            scanned++;
            const targets = new Map<string, string>();
            for (const f of fields) if (typeof rec.values[f] === 'string') for (const w of extractWikiLinks(rec.values[f] as string)) targets.set(normalizeTitle(w), w);
            for (const [key, written] of targets) {
              const k = `${aid}\u0000${tm.table.id}\u0000${key}`;
              if (!known.has(k)) known.set(k, (await this.resolveLink(tx, key, from, ctx)) !== null);
              if (!known.get(k)) broken.push({ rec, target: written });
            }
          }
          const labels = await recordLabels(tx, tm, [...new Set(broken.map((b) => b.rec.id))]);
          for (const b of broken) {
            if (links.length >= WIKI_BROKEN_LIMIT) {
              truncated = true;
              break;
            }
            links.push({ appId: aid, appName: model.def.app.name, tableId: tm.table.id, tableName: tm.table.name, recordId: b.rec.id, label: labels[b.rec.id] ?? '', target: b.target });
          }
        }, 'read');
      }
    }
    return { links, scanned, truncated };
  }

  // ================= Runtime: Schreiben =================

  async execute(cmd: Command): Promise<CommandResult> {
    if (cmd.clientOpId) {
      const dup = await this.duplicate(cmd);
      if (dup) return dup;
    }
    let tm: TableModel;
    try {
      tm = requireTable(await this.svc.model(cmd.appId), cmd.tableId);
    } catch (e) {
      return { ok: false, error: forgeError('command.target', (e as Error).message) };
    }

    let values: FieldValues | null = null;
    if (cmd.type === 'record.create') {
      values = withDefaults(tm, cmd.values);
      const issues = validateValues(tm, values, 'create');
      if (issues.length) return invalid(issues);
    }
    if (cmd.type === 'record.update') {
      const issues = validateValues(tm, cmd.patch, 'update');
      if (issues.length) return invalid(issues);
    }
    if (cmd.type === 'record.purge' && cmd.confirm !== 'purge') {
      return { ok: false, error: forgeError('command.confirm', 'Endgültiges Löschen muss ausdrücklich bestätigt werden') };
    }

    const txId = this.ws.uuid.next();
    const r = await inWriteTransaction(
      this.ws,
      this.session.actor,
      async (tx, ctx): Promise<RecordData | null> => {
        switch (cmd.type) {
          case 'record.create':
            return createRecord(tx, ctx, tm, values!);
          case 'record.update':
            return updateRecord(tx, ctx, tm, cmd.recordId, cmd.patch, cmd.expectedVersion);
          case 'record.delete': {
            const model = await this.svc.model(cmd.appId);
            await deleteWithReferences(tx, ctx, model, tm, cmd.recordId, new Set());
            return getRecord(tx, tm, cmd.recordId, { includeDeleted: true });
          }
          case 'record.restore':
            return restoreRecord(tx, ctx, tm, cmd.recordId);
          case 'record.purge':
            await purgeRecord(tx, ctx, tm, cmd.recordId);
            return null;
        }
      },
      tm,
      { txId, ...(cmd.clientOpId ? { clientOpId: cmd.clientOpId } : {}) },
    );
    if (!r.ok) {
      // Wettlauf um denselben clientOpId: der andere Aufruf hat gewonnen → als Duplikat beantworten.
      if (cmd.clientOpId) {
        const dup = await this.duplicate(cmd);
        if (dup) return dup;
      }
      const fieldId = (r.error.details as { fieldId?: string } | undefined)?.fieldId;
      return { ok: false, error: r.error, ...(fieldId ? { fieldIssues: [{ fieldId, code: r.error.code, message: r.error.message }] } : {}) };
    }
    await this.svc.emitTx(txId, this.session.origin);
    return { ok: true, txId, record: r.value, duplicate: false };
  }

  private async duplicate(cmd: Command): Promise<CommandResult | null> {
    const prev = await this.ws.storage.transaction((tx) => journalByClientOpId(tx, cmd.clientOpId!), 'read');
    if (!prev) return null;
    let record: RecordData | null = null;
    if (prev.tableId && prev.recordId) {
      try {
        record = await this.getRecordAny(cmd.appId, prev.tableId, prev.recordId);
      } catch {
        record = null;
      }
    }
    return { ok: true, txId: prev.txId, record, duplicate: true };
  }

  private async getRecordAny(appId: string, tableId: string, recordId: string): Promise<RecordData | null> {
    const tm = requireTable(await this.svc.model(appId), tableId);
    return this.ws.storage.transaction((tx) => getRecord(tx, tm, recordId, { includeDeleted: true }), 'read');
  }

  // ================= Automationen (ADR-0051) =================

  /** Protokoll der letzten Läufe (neueste zuerst), optional nur einer App. */
  async automationRuns(appId?: string): Promise<AutomationRun[]> {
    const s = await getWorkspaceSettings(this.ws);
    const runs = Array.isArray(s.automationRuns) ? (s.automationRuns as AutomationRun[]) : [];
    return appId ? runs.filter((r) => r.appId === appId) : runs;
  }

  /** Wartet, bis alle angestoßenen Automationen gelaufen sind (Tests, Oberfläche nach einer Änderung). */
  automationsIdle(): Promise<void> {
    return this.svc.automationsIdle();
  }

  /**
   * @internal Von ForgeService nach jeder Transaktion mit Herkunft „ui“ oder „integration“ aufgerufen:
   * findet passende Automationen (angelegt/geändert, Bedingung, beobachtete Felder) und führt sie aus.
   */
  async handleAutomationTx(entries: readonly StoredJournalEntry[]): Promise<void> {
    for (const e of entries) {
      if ((e.kind !== 'record.insert' && e.kind !== 'record.update') || !e.appId || !e.tableId || !e.recordId) continue;
      let model: AppModel;
      try {
        model = await this.svc.model(e.appId);
      } catch {
        continue; // App inzwischen gelöscht
      }
      const autos = enabledAutomations(model.def).filter((a) => a.tableId === e.tableId && a.trigger.kind === (e.kind === 'record.insert' ? 'record_created' : 'record_updated'));
      if (!autos.length) continue;
      const t = model.def.tables.find((x) => x.id === e.tableId)!;
      const after = await this.getRecord(e.appId, e.tableId, e.recordId);
      if (!after) continue;
      const changed = Object.keys((e.payload.values as Record<string, unknown> | undefined) ?? {});
      const before = e.kind === 'record.update' ? valuesBefore(t, after, (e.payload.before as Record<string, unknown> | undefined) ?? {}) : null;
      for (const a of autos) {
        if (!shouldFire(a, t, e.kind, after, before, changed, this.today())) continue;
        if (a.approval) {
          await this.requestApproval(model, a, a.trigger.kind, [after.id]);
          continue;
        }
        const r = await this.runAutomationActions(model, a, [after]);
        await this.logAutomationRun({ appId: e.appId, a, trigger: a.trigger.kind, records: 1, label: await this.recordLabel(model, t.id, after.id), causeTxId: e.txId, ...r });
      }
    }
  }

  /** Fällige zeitgesteuerte Automationen aller Apps ausführen (die Laufzeit ruft das regelmäßig auf, z. B. jede Minute). */
  async runDueAutomations(): Promise<AutomationRun[]> {
    // Mit Synchronisation laufen zeitgesteuerte Automationen nur auf dem dafür bestimmten Gerät (sonst doppelt, ADR-0082)
    const sync = await this.storedSync();
    if (sync.enabled && !sync.runsAutomations) return [];
    const now = this.ws.clock.nowMs();
    const s = await getWorkspaceSettings(this.ws);
    const last = (s.automationLastRun && typeof s.automationLastRun === 'object' ? s.automationLastRun : {}) as Record<string, string>;
    const out: AutomationRun[] = [];
    for (const app of await this.listApps()) {
      let model: AppModel;
      try {
        model = await this.svc.model(app.id);
      } catch {
        continue;
      }
      for (const a of enabledAutomations(model.def)) {
        const lastMs = last[a.id] ? Date.parse(last[a.id]!) : null;
        if (!isDue(a.trigger, lastMs, now)) continue;
        // Erst vermerken, dann laufen: ein langer Lauf startet nicht doppelt
        last[a.id] = new Date(now).toISOString();
        await updateWorkspaceSettings(this.ws, { automationLastRun: { ...last } });
        if (a.trigger.kind === 'date_reached') {
          // Datum erreicht (ADR-0071): Einträge seit dem letzten Lauf (verpasste Tage begrenzt nachholen)
          const where = dateReachedWhere(a, local(now).day, lastMs === null ? null : local(lastMs).day);
          if (!where) continue;
          const run = await this.runScheduled(model, a, a.trigger.kind, false, where);
          if (run) out.push(run);
          continue;
        }
        const run = await this.runScheduled(model, a, 'schedule', false);
        if (run) out.push(run);
      }
    }
    return out;
  }

  /** Zeitgesteuerte Automation sofort ausführen (Studio „Jetzt ausführen“, nur Designer, nur veröffentlichte Automationen). */
  async runAutomationNow(appId: string, automationId: string): Promise<Result<AutomationRun>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const model = await this.svc.model(appId);
    const a = (model.def.automations ?? []).find((x) => x.id === automationId);
    if (!a) return err(forgeError('automation.missing', 'Automation nicht gefunden – erst veröffentlichen'));
    if (a.trigger.kind !== 'schedule' && a.trigger.kind !== 'date_reached') return err(forgeError('automation.not_schedule', 'Nur zeitgesteuerte Automationen lassen sich von Hand starten'));
    // „Datum erreicht“ von Hand: die Einträge, deren Datum heute erreicht ist
    const today = this.today();
    const where = a.trigger.kind === 'date_reached' ? (dateReachedWhere(a, today, addDays(today, -1)) ?? undefined) : undefined;
    return ok((await this.runScheduled(model, a, 'manual', true, where))!);
  }

  /**
   * Probelauf (ADR-0092): wendet eine Automation – auch eine aus dem Entwurf – auf die vorhandenen Daten an, ohne etwas zu ändern.
   * Zeitgesteuert: alle Einträge, die die Bedingung erfüllen (wie „Jetzt ausführen“); „Datum erreicht“: heute erreicht;
   * angelegt/geändert: die letzten Einträge der Tabelle, auf die die Bedingung zutrifft. Je Eintrag die geplanten Wirkungen der Aktionen
   * samt Prüfung der Werte. Kein Command, kein Journal, kein Webhook, kein Hinweis.
   */
  async previewAutomation(appId: string, a: AutomationDef): Promise<Result<AutomationPreview>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const model = await this.svc.model(appId);
    const bad = automationProblems(model.def, a).find((p) => p.severity === 'error');
    if (bad) return err(forgeError('automation.preview_invalid', `${bad.message} – neue Felder und Tabellen erst veröffentlichen`));
    const t = model.def.tables.find((x) => x.id === a.tableId)!;
    const today = this.today();
    const clock = { nowIso: this.ws.nowIso(), today };
    let mode: AutomationPreview['mode'];
    let records: RecordData[];
    let scanned: number;
    let truncated = false;
    if (a.trigger.kind === 'schedule' || a.trigger.kind === 'date_reached') {
      const where = a.trigger.kind === 'date_reached' ? (dateReachedWhere(a, today, addDays(today, -1)) ?? undefined) : a.condition;
      const res = await this.query(appId, { tableId: t.id, ...(where ? { where } : {}), limit: SCHEDULE_BATCH });
      mode = a.trigger.kind === 'date_reached' ? 'today' : 'all';
      records = res.records;
      scanned = res.total;
      truncated = res.total > res.records.length;
    } else {
      const total = (await this.query(appId, { tableId: t.id, limit: 0 })).total;
      const res = await this.query(appId, { tableId: t.id, limit: PREVIEW_SAMPLE, offset: Math.max(total - PREVIEW_SAMPLE, 0) });
      mode = 'sample';
      scanned = res.records.length;
      records = res.records.filter((r) => conditionMatches(a, t, r.values, today)).reverse(); // neueste zuerst
    }
    const allow = await this.networkAllow();
    const out: AutomationPreviewRecord[] = [];
    for (const rec of records.slice(0, PREVIEW_SHOW)) {
      const effects: AutomationPreviewEffect[] = [];
      let problem: string | undefined;
      for (const act of a.actions) {
        if (act.kind === 'webhook') {
          effects.push({ kind: 'webhook', url: act.url, allowed: isAllowed(act.url, allow) });
          continue;
        }
        if (act.kind === 'notify') {
          effects.push({ kind: 'notify', message: act.message });
          continue;
        }
        const target = act.kind === 'create_record' ? model.def.tables.find((x) => x.id === act.tableId)! : t;
        const ttm = requireTable(model, target.id);
        const values = resolveAssignments(target, t, act.values, rec, clock);
        if (!values.ok) {
          problem ??= values.error.message;
          continue;
        }
        const patch = values.value as FieldValues;
        const issues = act.kind === 'create_record' ? validateValues(ttm, withDefaults(ttm, patch), 'create') : validateValues(ttm, patch, 'update');
        if (issues.length) problem ??= `${act.kind === 'create_record' ? `„${target.name}“, ` : ''}${target.fields.find((f) => f.id === issues[0]!.fieldId)?.label ?? ''}: ${issues[0]!.message}`;
        const after = { ...rec, values: { ...(act.kind === 'create_record' ? {} : rec.values), ...patch } } as RecordData;
        const labels = await this.previewLabels(model, target, [rec, after]);
        const fields = act.values.map((v) => target.fields.find((f) => f.id === v.fieldId)!).filter(Boolean);
        if (act.kind === 'create_record') effects.push({ kind: 'create_record', tableName: target.name, values: fields.map((f) => ({ label: f.label, value: displayValue(f, after, labels) })) });
        else
          effects.push({
            kind: 'set_fields',
            changes: fields.map((f) => {
              const before = displayValue(f, rec, labels);
              const next = displayValue(f, after, labels);
              return { label: f.label, before, after: next, changed: JSON.stringify(rec.values[f.id] ?? null) !== JSON.stringify(after.values[f.id] ?? null) };
            }),
          });
      }
      out.push({ recordId: rec.id, label: (await this.recordLabel(model, t.id, rec.id)) || '(ohne Namen)', effects, ...(problem ? { problem } : {}) });
    }
    return ok({ automationId: a.id, name: a.name, mode, scanned, matched: records.length, records: out, truncated: truncated || records.length > PREVIEW_SHOW });
  }

  /** Titel verknüpfter Einträge für die Anzeige im Probelauf. */
  private async previewLabels(model: AppModel, t: TableDef, recs: readonly RecordData[]): Promise<Record<string, Record<string, string>>> {
    const labels: Record<string, Record<string, string>> = {};
    await this.ws.storage.transaction(async (tx) => {
      for (const f of t.fields.filter((x) => x.type === 'reference' && !x.archived)) {
        const rel = [...model.relations.values()].find((x) => x.from.tableId === t.id && x.from.fieldId === f.id);
        const target = rel ? model.tables.get(rel.to.tableId) : undefined;
        const ids = [...new Set(recs.flatMap((r) => { const v = r.values[f.id]; return typeof v === 'string' ? [v] : Array.isArray(v) ? (v as string[]) : []; }))];
        if (target && ids.length) labels[f.id] = await recordLabels(tx, target, ids);
      }
    }, 'read');
    return labels;
  }

  /** Alle Einträge, die die Bedingung erfüllen (höchstens SCHEDULE_BATCH), mit den Aktionen bearbeiten. */
  private async runScheduled(model: AppModel, a: AutomationDef, trigger: AutomationRun['trigger'], logEmpty: boolean, whereOverride?: Filter): Promise<AutomationRun | null> {
    const appId = model.def.app.id;
    const where = whereOverride ?? a.condition;
    const res = await this.query(appId, { tableId: a.tableId, ...(where ? { where } : {}), limit: SCHEDULE_BATCH });
    if (!res.records.length && !logEmpty) return null;
    // Freigabe (ADR-0093): der Zeitplan legt nur einen wartenden Lauf an; „Jetzt ausführen“ (manual) ist selbst die Bestätigung
    if (a.approval && trigger !== 'manual') {
      if (res.records.length) await this.requestApproval(model, a, trigger, res.records.map((x) => x.id));
      return null;
    }
    const r = res.records.length ? await this.runAutomationActions(model, a, res.records) : { ok: true, message: 'Kein Eintrag erfüllt die Bedingung', txIds: [] };
    return this.logAutomationRun({ appId, a, trigger, records: res.records.length, ...r });
  }

  /** Aktionen für jeden Eintrag nacheinander; jede Datenänderung ist ein eigener Command (Journal, Akteur automation:<id>). */
  private async runAutomationActions(model: AppModel, a: AutomationDef, records: readonly RecordData[]): Promise<{ ok: boolean; message: string; txIds: string[] }> {
    const actor = this.svc.session({ actor: `automation:${a.id}`, role: 'user', origin: 'automation' });
    const appId = model.def.app.id;
    const t = model.def.tables.find((x) => x.id === a.tableId)!;
    const txIds: string[] = [];
    const done = { set: 0, created: 0, sent: 0, noticed: 0 };
    const notices: AutomationNotice[] = [];
    const clock = { nowIso: this.ws.nowIso(), today: this.today() };
    const failed = (rec: RecordData, msg: string) => ({ ok: false, message: `${records.length > 1 ? `Eintrag ${rec.id.slice(-6)}: ` : ''}${msg}`, txIds });
    for (const rec of records) {
      let current: RecordData = rec;
      for (const act of a.actions) {
        if (act.kind === 'set_fields') {
          const values = resolveAssignments(t, t, act.values, rec, clock);
          if (!values.ok) return failed(rec, values.error.message);
          const fresh = await actor.getRecord(appId, t.id, rec.id);
          if (!fresh) return failed(rec, 'Eintrag gibt es nicht mehr');
          const r = await actor.execute({ type: 'record.update', appId, tableId: t.id, recordId: rec.id, patch: values.value as FieldValues, expectedVersion: fresh.version });
          if (!r.ok) return failed(rec, r.fieldIssues?.[0] ? `${t.fields.find((f) => f.id === r.fieldIssues![0]!.fieldId)?.label ?? ''}: ${r.fieldIssues[0].message}` : r.error.message);
          if (r.record && r.record.version !== fresh.version) txIds.push(r.txId);
          current = (await actor.getRecord(appId, t.id, rec.id)) ?? current;
          done.set++;
        } else if (act.kind === 'create_record') {
          const target = model.def.tables.find((x) => x.id === act.tableId);
          if (!target) return failed(rec, 'Zieltabelle gibt es nicht mehr');
          const values = resolveAssignments(target, t, act.values, rec, clock);
          if (!values.ok) return failed(rec, values.error.message);
          const r = await actor.execute({ type: 'record.create', appId, tableId: target.id, values: values.value as FieldValues });
          if (!r.ok) return failed(rec, r.fieldIssues?.[0] ? `„${target.name}“, ${target.fields.find((f) => f.id === r.fieldIssues![0]!.fieldId)?.label ?? ''}: ${r.fieldIssues[0].message}` : r.error.message);
          txIds.push(r.txId);
          done.created++;
        } else if (act.kind === 'webhook') {
          const http = this.svc.options.http;
          if (!http) return failed(rec, 'Webhooks sind in dieser Umgebung nicht verfügbar');
          if (!isAllowed(act.url, await this.networkAllow())) return failed(rec, `${new URL(act.url).origin} ist nicht freigegeben – unter „Integrationen → Netz-Freigaben“ hinzufügen`);
          const body = { event: a.trigger.kind, at: clock.nowIso, automation: { id: a.id, name: a.name }, app: { id: appId, key: model.def.app.key, name: model.def.app.name }, table: { id: t.id, key: t.key, name: t.name }, record: toBridgeRecord(t, current) };
          try {
            const res = await http.request({ method: 'POST', url: act.url, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
            if (res.status < 200 || res.status >= 300) return failed(rec, `Webhook: ${new URL(act.url).origin} antwortet mit ${res.status}`);
          } catch (e) {
            return failed(rec, `Webhook: keine Antwort von ${new URL(act.url).origin} (${(e as Error).message})`);
          }
          done.sent++;
        } else if (act.kind === 'notify') {
          // Hinweis in CUONG OS (ADR-0071): gesammelt und am Ende gespeichert – keine Datenänderung, kein Journal
          notices.push({ id: this.ws.uuid.next(), at: clock.nowIso, appId, automationId: a.id, name: a.name, tableId: t.id, recordId: rec.id, label: await this.recordLabel(model, t.id, rec.id), message: act.message, read: false });
          done.noticed++;
        }
      }
    }
    if (notices.length) await this.addNotices(notices);
    const parts = [done.set && `${done.set}× Felder gesetzt`, done.created && `${done.created}× angelegt`, done.sent && `${done.sent}× Webhook gesendet`, done.noticed && `${done.noticed}× Hinweis`].filter(Boolean);
    return { ok: true, message: parts.join(', ') || 'Nichts zu tun', txIds };
  }

  // ================= Freigaben (ADR-0093) =================

  /** Läufe, die auf Freigabe warten, neueste zuerst; optional nur einer App. */
  async automationApprovals(appId?: string): Promise<AutomationApproval[]> {
    const s = await getWorkspaceSettings(this.ws);
    const list = Array.isArray(s.automationApprovals) ? (s.automationApprovals as AutomationApproval[]) : [];
    return appId ? list.filter((x) => x.appId === appId) : list;
  }

  private async saveApprovals(list: readonly AutomationApproval[]): Promise<void> {
    await updateWorkspaceSettings(this.ws, { automationApprovals: [...list] });
  }

  /**
   * Wartenden Lauf anlegen statt auszuführen. Angelegt/geändert: wartet der Eintrag schon für diese Automation, bleibt es bei einem
   * Lauf (er arbeitet bei der Freigabe mit den dann aktuellen Werten). Zeitgesteuert: der neue Lauf ersetzt einen wartenden derselben
   * Automation. Über APPROVAL_LIMIT fallen die ältesten weg und stehen im Protokoll.
   */
  private async requestApproval(model: AppModel, a: AutomationDef, trigger: AutomationApproval['trigger'], recordIds: readonly string[]): Promise<void> {
    const appId = model.def.app.id;
    let list = await this.automationApprovals();
    const single = recordIds.length === 1;
    if (single && list.some((x) => x.automationId === a.id && x.recordIds.includes(recordIds[0]!))) return;
    if (!single) list = list.filter((x) => x.automationId !== a.id);
    const label = single ? await this.recordLabel(model, a.tableId, recordIds[0]!) : '';
    const item: AutomationApproval = { id: this.ws.uuid.next(), at: this.ws.nowIso(), appId, automationId: a.id, name: a.name, trigger, tableId: a.tableId, recordIds: [...recordIds], ...(label ? { label } : {}) };
    const next = [item, ...list];
    const dropped = next.slice(APPROVAL_LIMIT);
    await this.saveApprovals(next.slice(0, APPROVAL_LIMIT));
    for (const d of dropped) await this.logApprovalOutcome(d, false, `Freigabe verfallen – mehr als ${APPROVAL_LIMIT} Läufe warteten`, []);
  }

  private async logApprovalOutcome(x: AutomationApproval, okFlag: boolean, message: string, txIds: string[], records = x.recordIds.length): Promise<AutomationRun> {
    const run: AutomationRun = { id: this.ws.uuid.next(), at: this.ws.nowIso(), appId: x.appId, automationId: x.automationId, name: x.name, trigger: x.trigger, records, ...(x.label ? { label: x.label } : {}), ok: okFlag, message, txIds };
    const prev = await this.automationRuns();
    await updateWorkspaceSettings(this.ws, { automationRuns: [run, ...prev].slice(0, RUN_LOG_SIZE) });
    return run;
  }

  /**
   * Wartenden Lauf freigeben: Er wird zuerst aus der Liste genommen (kein doppelter Lauf), dann mit der veröffentlichten Automation
   * und den aktuellen Einträgen ausgeführt; Einträge, die es nicht mehr gibt oder deren Bedingung nicht mehr zutrifft, entfallen.
   * Ist die Automation entfernt oder ausgeschaltet, läuft nichts (`automation.approval_stale`). Nur Designer.
   */
  async approveAutomation(approvalId: string): Promise<Result<AutomationRun>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const list = await this.automationApprovals();
    const x = list.find((y) => y.id === approvalId);
    if (!x) return err(forgeError('automation.approval_missing', 'Dieser Lauf wartet nicht mehr auf Freigabe'));
    await this.saveApprovals(list.filter((y) => y.id !== approvalId));
    let model: AppModel;
    try {
      model = await this.svc.model(x.appId);
    } catch {
      return err(forgeError('automation.approval_stale', 'Die App gibt es nicht mehr – nichts ausgeführt'));
    }
    const a = enabledAutomations(model.def).find((y) => y.id === x.automationId);
    if (!a) {
      await this.logApprovalOutcome(x, false, 'Nicht ausgeführt: Automation inzwischen entfernt oder ausgeschaltet', [], 0);
      return err(forgeError('automation.approval_stale', `„${x.name}“ ist inzwischen entfernt oder ausgeschaltet – nichts ausgeführt`));
    }
    const t = model.def.tables.find((y) => y.id === a.tableId)!;
    const today = this.today();
    const records: RecordData[] = [];
    for (const id of x.recordIds) {
      const rec = await this.getRecord(x.appId, a.tableId, id);
      if (rec && conditionMatches(a, t, rec.values, today)) records.push(rec);
    }
    if (!records.length) return ok(await this.logApprovalOutcome(x, true, 'Freigegeben – kein Eintrag erfüllt die Bedingung noch', [], 0));
    const r = await this.runAutomationActions(model, a, records);
    return ok(await this.logApprovalOutcome(x, r.ok, `Freigegeben: ${r.message}`, r.txIds, records.length));
  }

  /** Wartenden Lauf verwerfen: nichts wird ausgeführt, das Protokoll vermerkt es. Nur Designer. */
  async rejectAutomation(approvalId: string): Promise<Result<AutomationRun>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const list = await this.automationApprovals();
    const x = list.find((y) => y.id === approvalId);
    if (!x) return err(forgeError('automation.approval_missing', 'Dieser Lauf wartet nicht mehr auf Freigabe'));
    await this.saveApprovals(list.filter((y) => y.id !== approvalId));
    return ok(await this.logApprovalOutcome(x, true, 'Verworfen – nicht ausgeführt', []));
  }

  /** Hinweise aus Automationen (ADR-0071), neueste zuerst; optional nur einer App. */
  async automationNotices(appId?: string): Promise<AutomationNotice[]> {
    const s = await getWorkspaceSettings(this.ws);
    const list = Array.isArray(s.automationNotices) ? (s.automationNotices as AutomationNotice[]) : [];
    return appId ? list.filter((n) => n.appId === appId) : list;
  }

  /** Hinweise als gelesen markieren (ohne IDs: alle). Gibt die Anzahl der noch ungelesenen zurück. */
  async markNoticesRead(ids?: readonly string[]): Promise<number> {
    const want = ids ? new Set(ids) : null;
    const list = (await this.automationNotices()).map((n) => (!n.read && (!want || want.has(n.id)) ? { ...n, read: true } : n));
    await updateWorkspaceSettings(this.ws, { automationNotices: list });
    return list.filter((n) => !n.read).length;
  }

  private async addNotices(add: readonly AutomationNotice[]): Promise<void> {
    const prev = await this.automationNotices();
    await updateWorkspaceSettings(this.ws, { automationNotices: [...[...add].reverse(), ...prev].slice(0, NOTICE_LOG_SIZE) });
  }

  private async recordLabel(model: AppModel, tableId: string, id: string): Promise<string> {
    const tm = requireTable(model, tableId);
    return (await this.ws.storage.transaction((tx) => recordLabels(tx, tm, [id]), 'read'))[id] ?? '';
  }

  private async logAutomationRun(r: { appId: string; a: AutomationDef; trigger: AutomationRun['trigger']; records: number; label?: string; causeTxId?: string; ok: boolean; message: string; txIds: string[] }): Promise<AutomationRun> {
    const run: AutomationRun = { id: this.ws.uuid.next(), at: this.ws.nowIso(), appId: r.appId, automationId: r.a.id, name: r.a.name, trigger: r.trigger, records: r.records, ...(r.label ? { label: r.label } : {}), ok: r.ok, message: r.message, txIds: r.txIds, ...(r.causeTxId ? { causeTxId: r.causeTxId } : {}) };
    const prev = await this.automationRuns();
    await updateWorkspaceSettings(this.ws, { automationRuns: [run, ...prev].slice(0, RUN_LOG_SIZE) });
    return run;
  }

  // ================= Mitteilungen (ADR-0115) =================

  /**
   * Was jetzt zu melden ist. `known` nennt schon gemeldete Anlässe, `since` den Beginn der Mitteilungen – Früheres wird nicht
   * nachgeholt. Nur lesen. Scheitert ein Teil (z. B. eine beschädigte App), kommen die übrigen trotzdem; `problem` nennt den Grund.
   */
  async dueNotifications(settings: NotifySettings, since: number, known: (key: string) => boolean): Promise<{ messages: NotifyMessage[]; problem: string | null }> {
    const now = this.ws.clock.nowMs();
    const found: Occasion[] = [];
    let overview: NotifyMessage | null = null;
    let problem: string | null = null;
    const part = async (on: boolean, run: () => Promise<void>) => {
      if (on) await run().catch((e: unknown) => void (problem = (e as Error)?.message ?? String(e)));
    };
    const add = (x: Occasion) => {
      if (!known(x.key) && !heldBack(settings, x.kind, x.at, now)) found.push(x);
    };
    const recordTarget = (x: { appId: string; tableId: string; recordId: string }): NotifyTarget => ({ kind: 'record', appId: x.appId, tableId: x.tableId, recordId: x.recordId });

    await part(settings.events, async () => {
      const cal = unwrap(await this.calendarEvents(local(now - EVENT_GRACE_MS).day, local(now + settings.eventLead * 60_000).day));
      const { due } = await this.nexusSettings();
      const apple = settings.appleEvents ? null : await this.appleRecords('event');
      for (const e of cal.events) {
        if (!e.time || apple?.has(e.recordId) || due.some((d) => d.appId === e.appId && d.tableId === e.tableId)) continue;
        const at = momentOf(e.start, e.time);
        if (eventIsDue(at, settings.eventLead, since, now)) add({ key: `e:${e.recordId}:${e.start}T${e.time}`, kind: 'event', title: e.label, detail: e.appName, at, target: recordTarget(e) });
      }
    });

    const from = catchUpFrom(since, now);
    await part(settings.tasks, async () => {
      const days = { from: local(from).day, to: local(now).day };
      const open = await this.openDue(TASKS_PER_SOURCE, (f, type) => [{ op: 'gte', field: f.id, value: dayBound(days.from, type) }, { op: 'lt', field: f.id, value: dayBound(shiftDay(days.to, 1), type) }]);
      const apple = settings.appleReminders ? null : await this.appleRecords('reminder');
      for (const x of open.rows) {
        // Ohne Uhrzeit: steht in der Tagesübersicht
        if (!x.day || !x.time || apple?.has(x.recordId)) continue;
        const at = momentOf(x.day, x.time);
        if (at >= from && at <= now) add({ key: `t:${x.recordId}:${x.day}T${x.time}`, kind: 'task', title: x.label, detail: x.appName, at, target: recordTarget(x) });
      }
    });

    await part(settings.notices, async () => {
      // Beide Listen beginnen mit dem neuesten; gemeldet wird in der Reihenfolge, in der es geschah
      for (const n of [...(await this.automationNotices())].reverse()) {
        const at = Date.parse(n.at);
        if (!n.read && at >= from) add({ key: `n:${n.id}`, kind: 'notice', title: n.message, detail: [n.label, n.name].filter(Boolean).join(' · '), at, target: n.recordId ? recordTarget({ ...n, recordId: n.recordId }) : { kind: 'notices' } });
      }
      for (const x of [...(await this.automationApprovals())].reverse()) {
        const at = Date.parse(x.at);
        if (at >= from) add({ key: `a:${x.id}`, kind: 'approval', title: x.name, detail: x.label ?? '', at, target: { kind: 'notices' } });
      }
    });

    const today = this.today();
    const at = momentOf(today, settings.overviewAt);
    const key = `o:${today}`;
    await part(settings.overview && at >= since && now >= at && now < at + OVERVIEW_SPAN_MS && !known(key) && !heldBack(settings, 'overview', at, now), async () => {
      const day = await this.dayOverview(today);
      overview = { kind: 'overview', keys: [key], dueAt: at, expiresAt: at + OVERVIEW_SPAN_MS, target: day.cockpit ? { kind: 'app', appId: day.cockpit } : { kind: 'planning' }, content: { overview: day.overview } };
    });
    return { messages: [...(overview ? [overview] : []), ...toMessages(found, now)], problem };
  }

  /** Inhalt der Tagesübersicht; `cockpit` = Life-OS-App, in der „Mein Tag“ eingerichtet ist. */
  private async dayOverview(today: string): Promise<{ overview: DayOverview; cockpit: string | null }> {
    const plan = unwrap(await this.planning(today, 1));
    const day = plan.days[0]!;
    const overview: DayOverview = {
      events: day.events.map((e) => ({ label: e.label, time: e.start === today ? e.time : null })),
      tasks: day.tasks.map((t) => t.label),
      overdue: plan.overdue.length,
      contacts: [],
      focus: day.focus.filter((f) => !f.done).map((f) => f.label),
    };
    const own = await this.dayPlanApp();
    if (own) overview.goal = dayEntryOf(own.days, today)?.goal || null;
    for (const app of await this.listApps()) {
      const model = await this.svc.model(app.id);
      const contacts = model.def['x-cuong-crm'] === 1 ? model.def.tables.find((t) => t.key === 'kontakte' && !t.archived) : undefined;
      if (contacts) overview.contacts.push(...(await this.contactsDue(model, contacts, today)));
    }
    return { overview, cockpit: own?.appId ?? null };
  }

  /** Life-OS-App, in der „Mein Tag“ eingerichtet ist, mit den Einträgen ihrer Tage. */
  private async dayPlanApp(): Promise<{ appId: string; days: DayEntry[] } | null> {
    for (const app of await this.listApps()) {
      const model = await this.svc.model(app.id);
      const days = model.def['x-cuong-lifeos'] === 1 ? await this.dayEntries(model) : null;
      if (days) return { appId: app.id, days };
    }
    return null;
  }

  /** Namen der Kontakte mit offenen Erinnerungen bis heute, die neuesten zuerst. */
  private async contactsDue(model: AppModel, table: TableDef, today: string): Promise<string[]> {
    const due: { name: string; date: string }[] = [];
    for (const r of await this.allRecords(model, requireTable(model, table.id))) {
      try {
        const data = Object.fromEntries(table.fields.map((f) => [f.key, String(r.values[f.id] ?? '')]));
        const last = crmReminders(crmPerson(data), today).filter((x) => !x.done && x.date <= today).at(-1);
        if (last) due.push({ name: String(r.values[table.primaryFieldId] ?? ''), date: last.date });
      } catch {
        // Unlesbare Erinnerungen dieses Kontakts: Die CRM-Ansicht weist darauf hin
      }
    }
    return due.sort((a, b) => (a.date === b.date ? a.name.localeCompare(b.name, 'de') : a.date < b.date ? 1 : -1)).map((x) => x.name);
  }

  /** Einträge, die gerade mit Apple abgeglichen werden – Apple meldet sie selbst. */
  private async appleRecords(kind: AppleKind): Promise<Set<string>> {
    const s = await this.storedApple();
    const links = s.enabled ? s.links.filter((l) => l.kind === kind).map((l) => l.id) : [];
    return this.ws.storage.transaction((tx) => linkedRecords(tx, links), 'read');
  }

  // ================= Ordner verbinden (ADR-0072) =================

  /**
   * Abgleich einer Tabelle mit einem Ordner voller .md-Dateien. Der Dienst liest und schreibt keine Dateien: Die Oberfläche übergibt
   * den Ordnerinhalt und den Stand des letzten Abgleichs und schreibt/löscht danach, was `writes`/`deletes` nennen.
   * `apply: false` plant nur (Vorschau, benötigte Anhänge); `apply: true` führt alles außer offenen Konflikten aus.
   */
  async folderSync(appId: string, tableId: string, input: FolderSyncInput): Promise<Result<FolderSyncResult>> {
    const model = await this.svc.model(appId);
    const { tm, layout } = this.noteLayoutOf(model, tableId);
    const folder = this.folderFieldOf(layout, input.folderField);
    if (!folder.ok) return folder;
    const isMd = (p: string) => /\.(md|markdown)$/i.test(p) && !/(^|\/)\./.test(p) && !/(^|\/)(\.obsidian|\.trash|__MACOSX)\//.test(p);
    const md = input.files.filter((f) => isMd(f.path));
    if (md.length > FOLDER_SYNC_LIMIT) return err(forgeError('folder.too_many', `Höchstens ${FOLDER_SYNC_LIMIT} Markdown-Dateien je Ordner`));
    const dec = new TextDecoder('utf-8');
    const hashOf = new Map(md.map((f) => [f.path, sha256Bytes(f.bytes)]));
    const bytesOf = new Map(md.map((f) => [f.path, f.bytes]));
    let state = input.state && input.state.tableId === tableId ? input.state : null;
    let records = await this.allRecords(model, tm);
    // Umbenannt oder verschoben (z. B. in Obsidian): neue Datei trägt die forge_id einer verbundenen, nicht mehr vorhandenen Datei
    if (state) {
      const present = new Set(md.map((f) => f.path));
      const known = new Set(state.entries.map((e) => e.path));
      const gone = new Map(state.entries.filter((e) => !present.has(e.path)).map((e) => [e.recordId, e]));
      const moved = new Map<string, string>(); // alter Pfad → neuer Pfad
      for (const f of md) {
        if (known.has(f.path) || !gone.size) continue;
        const id = /^---[\s\S]*?^forge_id:\s*["']?([^"'\s]+)/m.exec(dec.decode(f.bytes.subarray(0, 4096)))?.[1];
        const e = id ? gone.get(id) : undefined;
        if (e && !moved.has(e.path)) {
          moved.set(e.path, f.path);
          gone.delete(id!);
        }
      }
      if (moved.size) state = { ...state, entries: state.entries.map((e) => (moved.has(e.path) ? { ...e, path: moved.get(e.path)! } : e)) };
    }
    let alive = new Map(records.map((r) => [r.id, r]));
    const entryBy = new Map((state?.entries ?? []).map((e) => [e.path, e]));
    const mappedIds = new Set((state?.entries ?? []).map((e) => e.recordId));
    // Neue Dateien zu noch nicht verbundenen Einträgen zuordnen: forge_id, sonst eindeutiger Titel
    const byTitle = new Map<string, string[]>();
    for (const r of records) {
      if (mappedIds.has(r.id)) continue;
      const k = normalizeTitle(String(r.values[layout.title.id] ?? ''));
      if (k) byTitle.set(k, [...(byTitle.get(k) ?? []), r.id]);
    }
    const parsed = new Map<string, ReturnType<typeof parseDocument>>();
    const parse = (path: string) => {
      if (!parsed.has(path)) parsed.set(path, parseDocument(layout, tm.table, dec.decode(bytesOf.get(path)!), { fallbackTitle: titleFromFileName(path) }));
      return parsed.get(path)!;
    };
    const matchNew: Record<string, string> = {};
    const claimed = new Set<string>();
    for (const f of md) {
      if (entryBy.has(f.path)) continue;
      const p = parse(f.path);
      if (!p.ok) continue;
      const byId = p.value.id && alive.has(p.value.id) && !mappedIds.has(p.value.id) ? p.value.id : undefined;
      const hits = byTitle.get(normalizeTitle(String(p.value.values[layout.title.key] ?? ''))) ?? [];
      const id = byId ?? (hits.length === 1 ? hits[0] : undefined);
      if (id && !claimed.has(id)) {
        matchNew[f.path] = id;
        claimed.add(id);
      }
    }
    // Erstes Verbinden: gleicher Inhalt wie die Fassung des Eintrags → nur verbinden
    const same = new Set<string>();
    const firstPairs = Object.entries(matchNew);
    if (firstPairs.length) {
      const recs = firstPairs.map(([, id]) => alive.get(id)!);
      const gen = await this.noteFiles(model, tm, layout, recs, folder.value, { pathOf: new Map(firstPairs.map(([path, id]) => [id, path])), taken: new Set(input.paths?.map((x) => x.toLocaleLowerCase('de-DE'))) });
      for (const [path] of firstPairs) if (gen.files[path] && sha256Bytes(gen.files[path]) === hashOf.get(path)) same.add(path);
    }
    const actions = planFolderSync(md.map((f) => ({ path: f.path, hash: hashOf.get(f.path)! })), records.map((r) => ({ id: r.id, version: r.version })), state, { matchNew, same, ...(input.prefer ? { prefer: input.prefer } : {}), ...(input.resolve ? { resolve: input.resolve } : {}) });
    const titleOf = (id: string | undefined, path: string) => (id && alive.get(id) ? String(alive.get(id)!.values[layout.title.id] ?? '') : titleFromFileName(path));
    const conflicts = actions.filter((a): a is Extract<FolderAction, { kind: 'conflict' }> => a.kind === 'conflict').map((a) => ({ path: a.path, recordId: a.recordId, title: titleOf(a.recordId, a.path), reason: a.reason }));
    const imports = actions.filter((a): a is Extract<FolderAction, { kind: 'import' }> => a.kind === 'import');
    // Anhänge, auf die zu lesende Dateien verweisen (nach Dateiname, wie Obsidian)
    const others = (input.paths ?? []).filter((p) => !isMd(p));
    const byBase = new Map<string, string[]>();
    for (const p of others) {
      const b = (p.split('/').pop() ?? p).toLocaleLowerCase('de-DE');
      byBase.set(b, [...(byBase.get(b) ?? []), p]);
    }
    const needAssets = new Set<string>();
    for (const a of imports) {
      const p = parse(a.path);
      if (!p.ok) continue;
      for (const link of [...Object.values(p.value.fileLinks ?? {}).flat(), ...(p.value.embeds ?? [])]) {
        const clean = link.replace(/^\.\//, '').replace(/#.*$/, '');
        const dir = a.path.includes('/') ? a.path.slice(0, a.path.lastIndexOf('/') + 1) : '';
        const exact = [dir + clean, clean].find((c) => others.includes(c));
        const hits = byBase.get((clean.split('/').pop() ?? clean).toLocaleLowerCase('de-DE')) ?? [];
        const hit = exact ?? (hits.length === 1 ? hits[0] : undefined);
        if (hit) needAssets.add(hit);
      }
    }
    const count = (k: FolderAction['kind']) => actions.filter((a) => a.kind === k).length;
    const counts = { imported: imports.length, exported: count('export'), removedRecords: count('remove_record'), removedFiles: count('remove_file'), conflicts: conflicts.length };
    const problems: { path: string; message: string }[] = [];
    for (const a of imports) {
      const p = parse(a.path);
      if (!p.ok) problems.push({ path: a.path, message: p.error.message });
    }
    if (!input.apply) return ok({ executed: false, counts, conflicts, needAssets: [...needAssets], writes: [], deletes: [], state: state ?? { tableId, entries: [] }, txIds: [], problems });
    if (problems.length) return ok({ executed: false, counts, conflicts, needAssets: [...needAssets], writes: [], deletes: [], state: state ?? { tableId, entries: [] }, txIds: [], problems });

    const txIds: string[] = [];
    const entries = new Map<string, FolderSyncEntry>();
    // 1. Dateien → Einträge (eine Transaktion); neue Einträge bekommen ihre ID vorab, damit die Zuordnung feststeht
    const idFor: Record<string, string> = {};
    for (const a of imports) idFor[a.path] = a.recordId ?? this.ws.uuid.next();
    if (imports.length) {
      const assets = (input.assets ?? []).filter((x) => needAssets.has(x.path));
      const r = await this.importDocuments(appId, tableId, [...imports.map((a) => ({ name: a.path, bytes: bytesOf.get(a.path)! })), ...assets.map((x) => ({ name: x.path, bytes: x.bytes }))], { mode: 'upsert', ids: idFor, ...(input.folderField ? { folderField: input.folderField } : {}) });
      if (!r.ok) return r;
      if (!r.value.executed) {
        const msgs = [...r.value.fileErrors.map((e) => ({ path: e.file, message: e.message })), ...r.value.tables.flatMap((t) => t.errors.map((e) => ({ path: e.file ?? '', message: e.message })))];
        return ok({ executed: false, counts, conflicts, needAssets: [...needAssets], writes: [], deletes: [], state: state ?? { tableId, entries: [] }, txIds: [], problems: msgs.length ? msgs : [{ path: '', message: 'Einlesen nicht ausgeführt' }] });
      }
      if (r.value.txId) txIds.push(r.value.txId);
      records = await this.allRecords(model, tm);
      alive = new Map(records.map((x) => [x.id, x]));
      for (const a of imports) {
        const rec = alive.get(idFor[a.path]!);
        if (rec) entries.set(a.path, { path: a.path, recordId: rec.id, hash: hashOf.get(a.path)!, version: rec.version });
      }
    }
    // 2. Einträge → Dateien
    const exportsList = actions.filter((a): a is Extract<FolderAction, { kind: 'export' }> => a.kind === 'export' && alive.has(a.recordId));
    const writes: { path: string; bytes: Uint8Array }[] = [];
    if (exportsList.length) {
      const pathOf = new Map(exportsList.filter((a) => a.path).map((a) => [a.recordId, a.path!]));
      const taken = new Set([...md.map((f) => f.path), ...(input.paths ?? [])].map((x) => x.toLocaleLowerCase('de-DE')));
      const gen = await this.noteFiles(model, tm, layout, exportsList.map((a) => alive.get(a.recordId)!), folder.value, { pathOf, taken });
      for (const [path, bytes] of Object.entries(gen.files)) writes.push({ path, bytes });
      for (const a of exportsList) {
        const path = gen.pathOf.get(a.recordId)!;
        entries.set(path, { path, recordId: a.recordId, hash: sha256Bytes(gen.files[path]!), version: alive.get(a.recordId)!.version });
      }
    }
    // 3. Löschen: Einträge in den Papierkorb (je ein Command), Dateien löscht die Oberfläche
    const deletes: string[] = [];
    for (const a of actions) {
      if (a.kind === 'remove_record') {
        const r = await this.execute({ type: 'record.delete', appId, tableId, recordId: a.recordId });
        if (r.ok) txIds.push(r.txId);
        else if (r.error.code !== 'record.not_found') problems.push({ path: a.path, message: r.error.message });
      } else if (a.kind === 'remove_file') deletes.push(a.path);
      else if (a.kind === 'keep') {
        const old = entryBy.get(a.path);
        const rec = alive.get(a.recordId);
        if (rec) entries.set(a.path, old && old.recordId === a.recordId ? old : { path: a.path, recordId: a.recordId, hash: hashOf.get(a.path)!, version: rec.version });
      } else if (a.kind === 'conflict') {
        // Offener Konflikt: alter Stand bleibt, damit er beim nächsten Mal wieder erscheint
        const old = entryBy.get(a.path);
        if (old) entries.set(a.path, old);
      }
    }
    return ok({ executed: true, counts, conflicts, needAssets: [...needAssets], writes, deletes, state: { tableId, entries: [...entries.values()].sort((a, b) => a.path.localeCompare(b.path)), at: this.ws.nowIso() }, txIds, problems });
  }

  // ================= Literatur (ADR-0073) =================

  private async literatureOf(appId: string) {
    const model = await this.svc.model(appId);
    const layout = literatureLayout(model.def);
    if (!layout) return err(forgeError('literature.not_literature', 'Keine Literatur-App (Vorlage „Literatur“)'));
    return ok({ model, layout, tm: requireTable(model, layout.sources.id) });
  }

  /** BibTeX oder RIS einlesen: Vorschau (apply false) oder neue Quellen und Personen in einer Transaktion; Dubletten bleiben draußen. */
  async importBibliography(appId: string, input: BibImportInput): Promise<Result<BibImportResult>> {
    const lit = await this.literatureOf(appId);
    if (!lit.ok) return lit;
    const { model, layout, tm } = lit.value;
    if (typeof input.text !== 'string') return err(forgeError('bib.input', 'Text fehlt'));
    const parsed = parseBibliography(input.text, input.format ?? 'auto');
    if (!parsed.format) return err(forgeError('bib.format', parsed.problems[0] ?? 'Format nicht erkannt'));
    if (!parsed.entries.length) return err(forgeError('bib.none', parsed.problems[0] ? `Keine lesbaren Einträge: ${parsed.problems[0]}` : 'Keine Einträge gefunden'));
    if (input.projectId && !layout.f.projekte) return err(forgeError('bib.project', 'Diese App hat kein Feld „Projekte“'));
    const current = (await this.ws.storage.transaction((tx) => listRecordsForExport(tx, tm), 'read')).filter((r) => !r.deletedAt);
    const dupIndex = new Map<string, { id: string; label: string }>();
    const taken = new Set<string>();
    for (const r of current) {
      const e = entryFromValues(layout, r.values);
      for (const k of duplicateKeys(e)) if (!dupIndex.has(k)) dupIndex.set(k, { id: r.id, label: e.title });
      if (e.key) taken.add(e.key.toLowerCase());
    }
    // Personen: vorhandene über den Namen, neue mit fester ID
    const personIds = new Map<string, string>();
    const newPersons: { id: string; name: string }[] = [];
    if (layout.persons && layout.personName && layout.f.personen) {
      const ptm = requireTable(model, layout.persons.id);
      const people = (await this.ws.storage.transaction((tx) => listRecordsForExport(tx, ptm), 'read')).filter((r) => !r.deletedAt);
      for (const p of people.sort((a, b) => a.id.localeCompare(b.id))) {
        const n = String(p.values[layout.personName.id] ?? '').trim().toLowerCase();
        if (n && !personIds.has(n)) personIds.set(n, p.id);
      }
    }
    const items: BibImportItem[] = [];
    const rows: Record<string, unknown>[] = [];
    for (const e of parsed.entries) {
      const keys = duplicateKeys(e);
      const dup = keys.map((k) => dupIndex.get(k)).find((x) => x) ?? null;
      if (!dup) {
        e.key = e.key && isCiteKey(e.key) && !taken.has(e.key.toLowerCase()) ? e.key : suggestCiteKey(e, taken);
        taken.add(e.key.toLowerCase());
        // Spätere gleiche Einträge derselben Datei gelten als Dublette
        for (const k of keys) dupIndex.set(k, { id: '', label: e.title });
        const row = rowFromEntry(layout, e);
        if (layout.f.personen && layout.persons) {
          const ids: string[] = [];
          for (const name of e.authors.slice(0, 50)) {
            const k = name.toLowerCase();
            let id = personIds.get(k);
            if (!id) {
              id = this.ws.uuid.next();
              personIds.set(k, id);
              newPersons.push({ id, name: name.slice(0, 200) });
            }
            if (!ids.includes(id)) ids.push(id);
          }
          if (ids.length) row[layout.f.personen.key] = ids;
        }
        if (input.projectId && layout.f.projekte) row[layout.f.projekte.key] = [input.projectId];
        rows.push(row);
      }
      if (items.length < 500) items.push({ title: e.title, authors: e.authors.join('; '), year: e.year, kind: e.kind, key: e.key, duplicateOf: dup });
    }
    const base = { format: parsed.format, total: parsed.entries.length, duplicates: parsed.entries.length - rows.length, items, problems: parsed.problems.slice(0, 50) };
    if (!input.apply || !rows.length) return ok({ ...base, executed: false, created: 0, newPersons: newPersons.length, errors: [] });
    const tables: { id: string; records: Record<string, unknown>[] }[] = [];
    if (newPersons.length && layout.persons && layout.personName) tables.push({ id: layout.persons.id, records: newPersons.map((p) => ({ id: p.id, [layout.personName!.key]: p.name })) });
    tables.push({ id: layout.sources.id, records: rows });
    const r = await this.importData(appId, { format: DATA_FORMAT, formatVersion: DATA_FORMAT_VERSION, tables }, { mode: 'add' });
    if (!r.ok) return r;
    const errors = r.value.tables.flatMap((t) => t.errors.map((e) => `${t.name}, Eintrag ${e.row}: ${e.message}`)).slice(0, 50);
    if (!r.value.executed) return ok({ ...base, executed: false, created: 0, newPersons: newPersons.length, errors: errors.length ? errors : ['Nicht eingelesen'] });
    return ok({ ...base, executed: true, created: rows.length, newPersons: newPersons.length, errors, ...(r.value.txId ? { txId: r.value.txId } : {}) });
  }

  /** Literaturverzeichnis (APA), BibTeX oder RIS: markierte Quellen, die eines Projekts oder alle. */
  async exportBibliography(appId: string, input: BibExportInput): Promise<Result<BibExportResult>> {
    const lit = await this.literatureOf(appId);
    if (!lit.ok) return lit;
    const { layout, tm } = lit.value;
    if (!['bibtex', 'ris', 'apa'].includes(input.format)) return err(forgeError('bib.format', 'Unbekanntes Format'));
    let records = (await this.ws.storage.transaction((tx) => listRecordsForExport(tx, tm), 'read')).filter((r) => !r.deletedAt);
    if (input.recordIds?.length) {
      const want = new Set(input.recordIds);
      records = records.filter((r) => want.has(r.id));
    } else if (input.projectId) {
      const pf = layout.f.projekte;
      if (!pf) return err(forgeError('bib.project', 'Diese App hat kein Feld „Projekte“'));
      records = records.filter((r) => Array.isArray(r.values[pf.id]) && (r.values[pf.id] as string[]).includes(input.projectId!));
    }
    const entries = records.map((r) => entryFromValues(layout, r.values)).sort(compareEntries);
    let missingKeys = 0;
    if (input.format !== 'apa') {
      const taken = new Set(entries.map((e) => e.key.toLowerCase()).filter(Boolean));
      for (const e of entries)
        if (!e.key) {
          missingKeys++;
          e.key = suggestCiteKey(e, taken);
          taken.add(e.key.toLowerCase());
        }
      return ok({ text: input.format === 'bibtex' ? toBibtex(entries) : toRis(entries), count: entries.length, missingKeys });
    }
    const runs = entries.map(formatApa);
    return ok({ text: runs.map(runsText).join('\n'), markdown: runs.map(runsMarkdown).join('\n\n'), entries: runs, count: entries.length, missingKeys });
  }

  /** Zitierschlüssel → Quelle aus den Literatur-Apps des Arbeitsbereichs (Groß/klein egal; bei gleichem Schlüssel die erste App). */
  async citeResolve(keys: readonly string[]): Promise<Record<string, CiteHit>> {
    const wanted = new Set(keys.slice(0, CITE_RESOLVE_LIMIT).map((k) => k.toLowerCase()));
    const out: Record<string, CiteHit> = {};
    if (!wanted.size) return out;
    for (const a of await this.listApps()) {
      const model = await this.svc.model(a.id);
      const layout = literatureLayout(model.def);
      if (!layout?.f.zitierschluessel) continue;
      const tm = requireTable(model, layout.sources.id);
      const keyField = layout.f.zitierschluessel.id;
      const records = await this.ws.storage.transaction((tx) => listRecordsForExport(tx, tm), 'read');
      for (const r of records) {
        if (r.deletedAt) continue;
        const k = String(r.values[keyField] ?? '').trim().toLowerCase();
        if (!k || !wanted.has(k) || out[k]) continue;
        const e = entryFromValues(layout, r.values);
        out[k] = { appId: a.id, tableId: tm.table.id, recordId: r.id, key: e.key, title: e.title, short: shortCite(e) };
      }
    }
    return out;
  }

  /** Wo eine Quelle zitiert wird: Einträge mit Markdown-Feldern in allen Apps, die [@schlüssel] enthalten. */
  async citeUsages(appId: string, recordId: string): Promise<CiteUsage[]> {
    const lit = await this.literatureOf(appId);
    const keyField = lit.ok ? lit.value.layout.f.zitierschluessel : undefined;
    if (!lit.ok || !keyField) return [];
    const { tm } = lit.value;
    const rec = await this.ws.storage.transaction((tx) => listRecordsForExport(tx, tm), 'read').then((rs) => rs.find((r) => r.id === recordId));
    const key = String(rec?.values[keyField.id] ?? '').trim();
    if (!key) return [];
    const k = key.toLowerCase();
    const out: CiteUsage[] = [];
    for (const a of await this.listApps()) {
      const model = await this.svc.model(a.id);
      for (const t of model.tables.values()) {
        const fields = this.wikiFields(t);
        if (!fields.length) continue;
        const leaves = fields.map((f) => ({ op: 'contains' as const, field: f, value: `@${key}` }));
        const hits = await this.ws.storage.transaction(async (tx) => {
          const r = await runQuery(tx, t, { tableId: t.table.id, where: leaves.length === 1 ? leaves[0]! : { op: 'or', args: leaves }, limit: 500 });
          const found = r.records.filter((x) => fields.some((f) => typeof x.values[f] === 'string' && extractCitations(x.values[f] as string).some((c) => c.toLowerCase() === k)));
          const labels = await recordLabels(tx, t, found.map((x) => x.id));
          return found.map((x) => ({ appId: a.id, appName: a.name, tableId: t.table.id, recordId: x.id, label: labels[x.id] ?? '' }));
        }, 'read');
        out.push(...hits);
        if (out.length >= 200) return out;
      }
    }
    return out.sort((x, y) => x.appName.localeCompare(y.appName, 'de') || x.label.localeCompare(y.label, 'de'));
  }

  /** Kennzeichen für die Oberfläche: ist das eine Literatur-App, und welche Tabelle sind die Quellen. */
  async literatureInfo(appId: string): Promise<{ sourcesTableId: string; projects: { id: string; label: string }[] } | null> {
    const model = await this.svc.model(appId);
    if (!isLiteratureApp(model.def)) return null;
    const layout = literatureLayout(model.def);
    if (!layout) return null;
    let projects: { id: string; label: string }[] = [];
    if (layout.projects) {
      const ptm = requireTable(model, layout.projects.id);
      projects = await this.ws.storage.transaction(async (tx) => {
        const rs = (await listRecordsForExport(tx, ptm)).filter((r) => !r.deletedAt);
        const labels = await recordLabels(tx, ptm, rs.map((r) => r.id));
        return rs.map((r) => ({ id: r.id, label: labels[r.id] ?? '' })).sort((a, b) => a.label.localeCompare(b.label, 'de'));
      }, 'read');
    }
    return { sourcesTableId: layout.sources.id, projects };
  }

  // ================= ICM-Workflow (ADR-0075) =================

  /** Tabelle „Workflows“ einer App aus der Vorlage „ICM-Workflow“ – für die Oberfläche; null bei anderen Apps. */
  async icmInfo(appId: string): Promise<{ workflowsTableId: string } | null> {
    const model = await this.svc.model(appId);
    if (!isIcmApp(model.def)) return null;
    const t = model.def.tables.find((x) => x.key === 'workflows' && !x.archived);
    return t ? { workflowsTableId: t.id } : null;
  }

  /** Stage-Contracts eines Workflows als Dateien nach ICM (`<ordner>/CONTEXT.md`, `stages/NN_name/CONTEXT.md`). */
  async icmContracts(appId: string, workflowId: string): Promise<Result<IcmContracts>> {
    const model = await this.svc.model(appId);
    if (!isIcmApp(model.def)) return err(forgeError('icm.not_icm', 'Keine ICM-App (Vorlage „ICM-Workflow“)'));
    const live = model.def.tables.filter((t) => !t.archived);
    const wt = live.find((t) => t.key === 'workflows');
    const st = live.find((t) => t.key === 'stages');
    if (!wt || !st) return err(forgeError('icm.layout', 'Die Tabellen „Workflows“ und „Stages“ fehlen'));
    const field = (t: TableDef, key: string) => t.fields.find((f) => f.key === key && !f.archived);
    const link = field(st, 'workflow');
    if (!link || link.type !== 'reference') return err(forgeError('icm.layout', 'In „Stages“ fehlt das Feld „Workflow“'));
    const wtm = requireTable(model, wt.id);
    const stm = requireTable(model, st.id);
    const [workflows, stages] = await this.ws.storage.transaction(async (tx) => [await listRecordsForExport(tx, wtm), await listRecordsForExport(tx, stm)] as const, 'read');
    const w = workflows.find((r) => r.id === workflowId && !r.deletedAt);
    if (!w) return err(forgeError('icm.workflow', 'Workflow nicht gefunden'));
    const text = (t: TableDef, values: Record<string, unknown>, key: string) => {
      const f = field(t, key);
      const v = f ? values[f.id] : undefined;
      if (v == null) return '';
      if (f?.type === 'single_select') return ((f.options?.choices ?? []) as { id: string; label: string }[]).find((c) => c.id === v)?.label ?? '';
      return typeof v === 'string' || typeof v === 'number' ? String(v) : '';
    };
    const name = text(wt, w.values, 'name') || String(w.values[wt.primaryFieldId] ?? '');
    const list: IcmStage[] = stages
      .filter((r) => !r.deletedAt && r.values[link.id] === workflowId)
      .map((r) => ({
        nr: Number(text(st, r.values, 'nr')) || 0,
        title: text(st, r.values, 'titel') || String(r.values[st.primaryFieldId] ?? ''),
        executor: text(st, r.values, 'ausfuehrung'),
        inputs: text(st, r.values, 'inputs'),
        process: text(st, r.values, 'ablauf'),
        outputs: text(st, r.values, 'outputs'),
        verify: text(st, r.values, 'pruefung'),
        gate: r.values[field(st, 'freigabe')?.id ?? ''] === true,
        gateText: text(st, r.values, 'freigabe_text'),
      }));
    const wf = { name, purpose: text(wt, w.values, 'zweck'), folder: text(wt, w.values, 'ordner'), rules: text(wt, w.values, 'regeln'), references: text(wt, w.values, 'referenzen'), stages: list };
    return ok({ workflowId, name, folder: icmSlug(wf.folder || name), files: icmContractFiles(wf), problems: icmProblems(wf) });
  }

  // ================= Life OS (ADR-0059) =================

  /**
   * Cockpit für Apps aus der Vorlage „Life OS“ (Kennzeichen `x-cuong-lifeos`): Scorecard, Fokus, Heute, Review-Rhythmus, Hinweise.
   * Tabellen und Felder werden über ihre Schlüssel gefunden, Auswahlwerte über ihre Bezeichnung; fehlt etwas, gibt es kein Cockpit.
   */
  async lifeOs(appId: string): Promise<Result<LifeOsOverview & { affirmations: AffirmationsView; day: DayView }>> {
    const model = await this.svc.model(appId);
    const def = model.def;
    if (def['x-cuong-lifeos'] !== 1) return err(forgeError('lifeos.not_lifeos', 'Keine Life-OS-App'));
    const t = (key: string) => def.tables.find((x) => x.key === key && !x.archived);
    const need = ['lebensbereiche', 'bewertungen', 'visionen', 'ziele', 'aufgaben', 'gewohnheiten', 'abhakliste', 'reviews'];
    if (need.some((k) => !t(k))) return err(forgeError('lifeos.incomplete', 'Die Life-OS-Tabellen wurden verändert – das Cockpit ist nicht verfügbar'));
    const f = (table: string, key: string) => t(table)!.fields.find((x) => x.key === key && !x.archived);
    const choiceLabel = (table: string, key: string) => {
      const field = f(table, key);
      const list = (field?.options?.choices ?? []) as { id: string; label: string }[];
      return (v: unknown) => list.find((c) => c.id === v)?.label ?? null;
    };
    const rows = async (key: string) => this.allRecords(model, requireTable(model, t(key)!.id));
    const val = (r: RecordData, table: string, key: string) => {
      const field = f(table, key);
      return field ? (r.values[field.id] ?? null) : null;
    };
    const str = (v: unknown) => (typeof v === 'string' ? v : null);
    const num = (v: unknown) => (typeof v === 'number' ? v : null);
    const ids = (v: unknown) => (Array.isArray(v) ? (v as string[]) : typeof v === 'string' ? [v] : []);
    const [areas, assessments, visions, goals, habits, checkins, tasks, reviews] = await Promise.all(['lebensbereiche', 'bewertungen', 'visionen', 'ziele', 'gewohnheiten', 'abhakliste', 'aufgaben', 'reviews'].map(rows));
    const pillarField = f('lebensbereiche', 'saeule');
    const pillars = ((pillarField?.options?.choices ?? []) as { id: string; label: string; archived?: boolean }[]).filter((c) => !c.archived).map((c) => ({ id: c.id, label: c.label }));
    const visionStatus = choiceLabel('visionen', 'status');
    const goalStatus = choiceLabel('ziele', 'status');
    const habitKind = choiceLabel('gewohnheiten', 'art');
    const frequency = choiceLabel('gewohnheiten', 'haeufigkeit');
    const cadence = choiceLabel('reviews', 'rhythmus');
    const FREQ: Record<string, HabitFrequency> = { Täglich: 'tag', Wöchentlich: 'woche', Monatlich: 'monat' };
    const CAD: Record<string, Cadence> = { Täglich: 'tag', Wöchentlich: 'woche', Monatlich: 'monat', Quartal: 'quartal', Jährlich: 'jahr' };
    const input: LifeOsInput = {
      today: this.today(),
      pillars,
      areas: areas!.map((r) => ({ id: r.id, name: String(val(r, 'lebensbereiche', 'name') ?? ''), pillar: str(val(r, 'lebensbereiche', 'saeule')), order: num(val(r, 'lebensbereiche', 'reihenfolge')) })),
      assessments: assessments!.flatMap((r) => {
        const area = str(val(r, 'bewertungen', 'lebensbereich'));
        const date = str(val(r, 'bewertungen', 'datum'));
        const score = num(val(r, 'bewertungen', 'zufriedenheit_0_100'));
        return area && date && score !== null ? [{ area, date, score }] : [];
      }),
      visions: visions!.map((r) => ({ id: r.id, title: String(val(r, 'visionen', 'titel') ?? ''), active: visionStatus(val(r, 'visionen', 'status')) === 'Aktiv' })),
      goals: goals!.map((r) => ({ id: r.id, title: String(val(r, 'ziele', 'titel') ?? ''), priority: val(r, 'ziele', 'jahres_prioritaet') === true, active: goalStatus(val(r, 'ziele', 'status')) === 'Aktiv', vision: str(val(r, 'ziele', 'vision')), areas: ids(val(r, 'ziele', 'lebensbereiche')), progress: num(val(r, 'ziele', 'fortschritt')) })),
      habits: habits!.map((r) => ({ id: r.id, name: String(val(r, 'gewohnheiten', 'name') ?? ''), supporting: habitKind(val(r, 'gewohnheiten', 'art')) === 'Unterstützend (Priorität)', goal: str(val(r, 'gewohnheiten', 'ziel')), active: val(r, 'gewohnheiten', 'aktiv') !== false, frequency: FREQ[frequency(val(r, 'gewohnheiten', 'haeufigkeit')) ?? ''] ?? 'tag', target: Math.max(1, num(val(r, 'gewohnheiten', 'zielwert_je_zeitraum')) ?? 1) })),
      checkins: checkins!.flatMap((r) => {
        const habit = str(val(r, 'abhakliste', 'gewohnheit'));
        const date = str(val(r, 'abhakliste', 'datum'));
        return habit && date ? [{ habit, date, qty: num(val(r, 'abhakliste', 'menge')) ?? 1 }] : [];
      }),
      tasks: tasks!.map((r) => ({ id: r.id, title: String(val(r, 'aufgaben', 'titel') ?? ''), today: val(r, 'aufgaben', 'heute_wichtig') === true, done: val(r, 'aufgaben', 'erledigt') === true, due: str(val(r, 'aufgaben', 'faellig_am')) })),
      reviews: reviews!.flatMap((r) => {
        const c = CAD[cadence(val(r, 'reviews', 'rhythmus')) ?? ''];
        const date = str(val(r, 'reviews', 'datum'));
        return c && date ? [{ cadence: c, date }] : [];
      }),
    };
    // „Mein Tag“ (ADR-0111): Ein abgeschlossener Tag zählt als tägliches Review
    const days = await this.dayEntries(model);
    for (const d of days ?? []) if (d.result) input.reviews.push({ cadence: 'tag', date: d.date });
    const overview = lifeOsOverview(input);
    const aff = await this.affirmationData(model);
    return ok({
      ...overview,
      affirmations: aff ? affirmationsView(aff.cards, aff.draws, input.today) : { state: 'missing', today: null, recent: [] },
      day: days ? await this.dayView(appId, t('aufgaben')!.id, days, input, overview) : { state: 'missing' },
    });
  }

  /** Einträge der Tabelle „Tage“ (ADR-0111); null, wenn sie fehlt oder umgebaut wurde. */
  private async dayEntries(model: AppModel): Promise<DayEntry[] | null> {
    const table = dayTable(model.def);
    if (!table) return null;
    const f = (key: string) => table.fields.find((x) => x.key === key && !x.archived)!;
    const choices = f('erreicht').options?.choices ?? [];
    return (await this.allRecords(model, requireTable(model, table.id))).flatMap((r) => {
      const text = (key: string) => { const v = r.values[f(key).id]; return typeof v === 'string' && v ? v : null; };
      const date = text('datum');
      const label = choices.find((c) => c.id === text('erreicht'))?.label;
      return date ? [{ id: r.id, date, goal: text('ziel_des_tages') ?? '', goalId: text('ziel'), intention: text('vorsatz'), result: DAY_RESULTS.find((x) => x.label === label)?.result ?? null, review: text('rueckblick'), createdAt: r.createdAt }] : [];
    });
  }

  /** Stand für „Mein Tag“: heutiger Eintrag, Fokus und Termine aus der Planung, Vorschläge und Verlauf. */
  private async dayView(appId: string, taskTableId: string, days: DayEntry[], input: LifeOsInput, overview: LifeOsOverview): Promise<DayView> {
    const today = input.today;
    const own = new Map(input.tasks.map((t) => [t.id, t]));
    const isOwn = (x: PlanRef) => x.appId === appId && x.tableId === taskTableId;
    const due = (await this.nexusSettings()).due;
    // Aufgaben dieser App lassen sich auch abhaken, wenn sie keine Aufgabenquelle der Planung sind
    const focusOn = async (refs: readonly PlanRef[]) => (await this.resolveFocus(refs, due)).map((x) => (isOwn(x) ? { ...x, own: true, canComplete: true, done: own.get(x.recordId)?.done ?? false } : { ...x, own: false }));
    const plan = await this.planningSettings();
    const focus = await focusOn(plan.focus[today] ?? []);
    const last = Object.keys(plan.focus).filter((d) => d < today).sort().at(-1) ?? null;
    const carried = last ? (await focusOn(plan.focus[last]!)).filter((x) => !x.done && x.canComplete) : [];
    const suggestions: DaySuggestion[] = [];
    const add = (s: DaySuggestion) => { if (![...focus, ...suggestions].some((x) => sameRef(x, s))) suggestions.push(s); };
    for (const x of carried) add({ appId: x.appId, tableId: x.tableId, recordId: x.recordId, label: x.label, openFrom: last });
    for (const x of overview.today.tasks) add({ appId, tableId: taskTableId, recordId: x.id, label: x.title, openFrom: null });
    const cal = await this.calendarEvents(today, today);
    const events = cal.ok ? cal.value.events.filter((e) => !due.some((d) => d.appId === e.appId && d.tableId === e.tableId)).map(({ recordId, label, time }) => ({ recordId, label, time })) : [];
    const entry = dayEntryOf(days, today);
    const goals = input.goals.filter((g) => g.active || g.id === entry?.goalId).sort((a, b) => Number(b.priority) - Number(a.priority) || a.title.localeCompare(b.title, 'de')).map(({ id, title }) => ({ id, title }));
    return { state: 'ready', today, entry, goals, focus, suggestions: suggestions.slice(0, 6), events, ...dayHistory(days, today) };
  }

  /** Tabelle „Tage“ und, falls sie fehlen, die Affirmationen ergänzen (ADR-0111, nur Designer; Regeln wie ADR-0103). */
  async lifeOsSetupDay(appId: string): Promise<Result<true>> {
    return this.extendLifeOs(appId, (def) => !!dayTable(def), withDayPlan, forgeError('lifeos.day_taken', 'Es gibt schon eine Tabelle „Tage“ mit anderem Aufbau – bitte im Studio umbenennen oder archivieren und entfernen'));
  }

  /** Heutigen Tag anlegen oder ändern (ADR-0111): ein Command mit Journal; höchstens ein Eintrag je Tag. */
  async lifeOsSaveDay(appId: string, input: DayInput, clientOpId?: string): Promise<Result<{ txId: string }>> {
    const model = await this.svc.model(appId);
    const table = model.def['x-cuong-lifeos'] === 1 ? dayTable(model.def) : null;
    const days = table ? await this.dayEntries(model) : null;
    if (!table || !days) return err(forgeError('lifeos.no_day', '„Mein Tag“ ist in dieser App nicht eingerichtet'));
    const f = (key: string) => table.fields.find((x) => x.key === key && !x.archived)!;
    const text = (v: unknown) => String(v ?? '').trim() || null;
    const values: Record<string, string | null> = {};
    if (input.goal !== undefined) values[f('ziel_des_tages').id] = text(input.goal);
    if (input.goalId !== undefined) values[f('ziel').id] = input.goalId;
    if (input.intention !== undefined) values[f('vorsatz').id] = text(input.intention);
    if (input.review !== undefined) values[f('rueckblick').id] = text(input.review);
    if (input.result !== undefined) {
      const label = DAY_RESULTS.find((x) => x.result === input.result)?.label;
      const choice = f('erreicht').options?.choices?.find((c) => c.label === label && !c.archived)?.id ?? null;
      if (input.result !== null && !choice) return err(forgeError('lifeos.day_result', 'Unbekanntes Ergebnis für den Tag'));
      values[f('erreicht').id] = choice;
    }
    const today = this.today();
    const entry = dayEntryOf(days, today);
    if (values[f('ziel_des_tages').id] === null || (!entry && !values[f('ziel_des_tages').id])) return err(forgeError('lifeos.day_goal', 'Bitte zuerst das Ziel des Tages eintragen'));
    const op = clientOpId ? { clientOpId } : {};
    const cur = entry ? await this.getRecord(appId, table.id, entry.id) : null;
    const r = cur
      ? await this.execute({ type: 'record.update', appId, tableId: table.id, recordId: cur.id, patch: values as FieldValues, expectedVersion: cur.version, ...op })
      : await this.execute({ type: 'record.create', appId, tableId: table.id, values: { ...values, [f('datum').id]: today } as FieldValues, ...op });
    return r.ok ? ok({ txId: r.txId }) : err(r.error);
  }

  /** Karten und Verlauf (ADR-0103); null, wenn die Tabellen fehlen oder umgebaut wurden. */
  private async affirmationData(model: AppModel): Promise<{ cards: AffirmationCard[]; draws: CardDraw[]; tables: { cards: TableDef; draws: TableDef } } | null> {
    const tables = affirmationTables(model.def);
    if (!tables) return null;
    const read = (t: TableDef, r: RecordData, key: string): unknown => {
      const f = t.fields.find((x) => x.key === key && !x.archived)!;
      const v = r.values[f.id] ?? null;
      return f.type === 'single_select' ? (f.options?.choices?.find((c) => c.id === v)?.label ?? null) : v;
    };
    const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
    const cards = (await this.allRecords(model, requireTable(model, tables.cards.id))).map((r) => {
      const v = (k: string) => read(tables.cards, r, k);
      return { id: r.id, text: text(v('affirmation')) ?? '', english: text(v('englisch')), vietnamese: text(v('vietnamesisch')), category: text(v('kategorie')), active: v('aktiv') !== false };
    });
    const draws = (await this.allRecords(model, requireTable(model, tables.draws.id))).flatMap((r) => {
      const v = (k: string) => read(tables.draws, r, k);
      const date = text(v('datum'));
      return date ? [{ id: r.id, date, text: text(v('affirmation')) ?? '', card: text(v('karte')), day: v('art') === DAY_CARD, language: text(v('sprache')), createdAt: r.createdAt }] : [];
    });
    return { cards, draws, tables };
  }

  /**
   * Tabellen „Affirmationen“ und „Gezogene Karten“ in einer Life-OS-App ergänzen (ADR-0103, nur Designer): rein additive
   * Veröffentlichung mit Schnappschuss. Schon eingerichtet → ohne Änderung ok; offener Studio-Entwurf → abgelehnt.
   */
  async lifeOsSetupAffirmations(appId: string): Promise<Result<true>> {
    return this.extendLifeOs(appId, (def) => !!affirmationTables(def), withAffirmations, forgeError('lifeos.affirmations_taken', 'Es gibt schon eine Tabelle „Affirmationen“ oder „Gezogene Karten“ mit anderem Aufbau – bitte im Studio umbenennen oder archivieren und entfernen'));
  }

  private async extendLifeOs(appId: string, present: (def: AppDefinition) => boolean, extend: typeof withAffirmations, taken: ForgeError): Promise<Result<true>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const def = (await this.svc.model(appId)).def;
    if (def['x-cuong-lifeos'] !== 1) return err(forgeError('lifeos.not_lifeos', 'Keine Life-OS-App'));
    if (present(def)) return ok(true);
    if (await loadDraft(this.ws, appId)) return err(forgeError('lifeos.draft_open', 'Für diese App liegt ein Entwurf im Studio – bitte zuerst veröffentlichen oder verwerfen'));
    const next = extend(def, { random: this.ws.random, nowIso: this.ws.nowIso() });
    if (!next) return err(taken);
    const p = await planMigration(this.ws, appId, next);
    if (!p.ok) return p;
    if (p.value.plan.severity !== 'safe') return err(forgeError('lifeos.extend_unsafe', 'Die Ergänzung wäre keine reine Erweiterung'));
    const txId = newTxId(this.ws);
    const r = await applyMigration(this.ws, appId, next, { actor: this.session.actor, confirmedSteps: [], expectedDefinitionHash: p.value.plan.definitionHash, source: 'studio', txId, ...this.migrationSnapshot() });
    if (!r.ok) return r;
    this.svc.invalidate(appId);
    await this.svc.emitTx(txId, this.session.origin);
    return ok(true);
  }

  /** Tageskarte ziehen (ADR-0103): höchstens eine je Tag; ist sie schon gezogen, kommt sie unverändert zurück (`txId` null). */
  async lifeOsDrawCard(appId: string, clientOpId?: string): Promise<Result<{ text: string; txId: string | null }>> {
    const model = await this.svc.model(appId);
    const data = model.def['x-cuong-lifeos'] === 1 ? await this.affirmationData(model) : null;
    if (!data) return err(forgeError('lifeos.no_affirmations', 'Affirmationen sind in dieser App nicht eingerichtet'));
    const existing = dayCardOf(data.draws, this.today());
    if (existing) return ok({ text: existing.text, txId: null });
    const card = pickDayCard(data.cards, data.draws, (n) => randomIndex(this.ws.random, n));
    if (!card) return err(forgeError('lifeos.no_cards', 'Noch keine aktive Karte vorhanden'));
    // Sprache wie beim letzten Ziehen
    const last = data.draws.reduce<CardDraw | null>((m, d) => (d.language && (!m || d.createdAt > m.createdAt) ? d : m), null)?.language ?? 'Deutsch';
    const t = data.tables.draws;
    const f = (key: string) => t.fields.find((x) => x.key === key && !x.archived)!;
    const choice = (key: string, label: string) => f(key).options?.choices?.find((c) => c.label === label && !c.archived)?.id ?? null;
    const text = cardText(card, last);
    const r = await this.execute({
      type: 'record.create',
      appId,
      tableId: t.id,
      values: { [f('affirmation').id]: text, [f('datum').id]: this.today(), [f('karte').id]: card.id, [f('art').id]: choice('art', DAY_CARD), [f('sprache').id]: choice('sprache', last) },
      ...(clientOpId ? { clientOpId } : {}),
    });
    return r.ok ? ok({ text, txId: r.txId }) : err(r.error);
  }

  // ================= Rückgängig =================

  async recentTransactions(limit = 20): Promise<{ txId: string; kinds: string[]; at: string }[]> {
    return this.ws.storage.transaction((tx) => recentTransactions(tx, limit), 'read');
  }

  /**
   * Macht eine Transaktion rückgängig, indem die Umkehrung als NEUE Transaktion geschrieben wird.
   * Konflikt, wenn ein betroffener Datensatz seitdem erneut geändert wurde. Ausnahme (ADR-0116): Hat eine Automation auf genau
   * diese Transaktion hin denselben Datensatz ergänzt (etwa „Erledigt am“), gehört das dazu und wird mit zurückgenommen.
   */
  async undo(txId: string): Promise<Result<{ txId: string }>> {
    const entries = await this.ws.storage.transaction((tx) => journalOfTx(tx, txId), 'read');
    if (!entries.length) return err(forgeError('undo.not_found', 'Transaktion nicht gefunden'));
    if (entries.some((e) => e.kind === 'definition.publish')) return err(forgeError('undo.not_supported', 'Strukturänderungen werden über die Wiederherstellung des Schnappschusses zurückgenommen'));
    if (entries.some((e) => e.kind.startsWith('html.'))) return err(forgeError('undo.not_supported', 'Änderungen an HTML-Apps werden über deren Fassungen zurückgenommen'));
    if (entries.some((e) => e.kind === 'app.delete')) return err(forgeError('undo.not_supported', 'Eine gelöschte App kommt über den Schnappschuss „Vor dem Löschen der App …“ unter „Daten & Sicherung“ zurück'));
    if (entries.some((e) => e.kind === 'record.purge' || e.kind === 'tx.undo' || e.payload.purged)) return err(forgeError('undo.not_supported', 'Endgültig gelöschte Daten und Rückgängig-Schritte können nicht rückgängig gemacht werden'));

    const conflict = () => fail(forgeError('undo.conflict', 'Der Datensatz wurde seitdem erneut geändert – Rückgängig nicht möglich'));
    const newTx = this.ws.uuid.next();
    const attempt = async () => {
      const reactions = new Set((await this.automationRuns()).filter((r) => r.causeTxId === txId).flatMap((r) => r.txIds));
      return inWriteTransaction(
        this.ws,
        this.session.actor,
        async (tx, ctx) => {
          if (await isUndone(tx, txId)) return fail(forgeError('undo.already', 'Wurde bereits rückgängig gemacht'));
          const later = await journalAfterTx(tx, txId);
          if (later.some((e) => e.kind !== 'record.update' || !reactions.has(e.txId))) return conflict();
          const touched = new Set<string>();
          for (const e of [...entries, ...later].sort((x, y) => y.seq - x.seq)) {
            const tm = requireTable(await this.svc.model(e.appId!), e.tableId!);
            const current = await getRecord(tx, tm, e.recordId!, { includeDeleted: true });
            if (!current || (!touched.has(current.id) && current.hlc !== e.hlc)) return conflict();
            touched.add(current.id);
            switch (e.kind) {
              case 'record.insert':
                await deleteRecord(tx, ctx, tm, current.id);
                break;
              case 'record.delete':
                await restoreRecord(tx, ctx, tm, current.id);
                break;
              case 'record.restore':
                await deleteRecord(tx, ctx, tm, current.id);
                break;
              case 'record.update': {
                const before = (e.payload.before ?? {}) as Record<string, unknown>;
                const patch: Record<string, unknown> = {};
                for (const [fieldId, json] of Object.entries(before)) {
                  const m = tm.fields.get(fieldId);
                  if (!m) continue;
                  const v = m.module.fromJson(json, m.spec);
                  if (!v.ok) return fail(forgeError('undo.value', `Alter Wert für „${m.field.label}“ nicht lesbar`));
                  patch[fieldId] = v.value;
                }
                await updateRecord(tx, ctx, tm, current.id, patch as FieldValues, current.version);
                break;
              }
            }
          }
          await writeJournal(tx, ctx, { kind: 'tx.undo', payload: { undoOf: txId } });
        },
        undefined,
        { txId: newTx },
      );
    };
    let r = await attempt();
    // Eine Automation, die gerade noch auf diese Änderung reagiert, vermerkt ihren Lauf erst am Ende
    if (!r.ok && r.error.code === 'undo.conflict') {
      await this.svc.automationsIdle();
      r = await attempt();
    }
    if (!r.ok) return r;
    await this.svc.emitTx(newTx, this.session.origin);
    return ok({ txId: newTx });
  }

  // ================= Backup, Einstellungen, Integrität =================

  async settings(): Promise<{ lastBackupAt: string | null; onboardingDismissed: boolean }> {
    const s = await getWorkspaceSettings(this.ws);
    return { lastBackupAt: typeof s.lastBackupAt === 'string' ? s.lastBackupAt : null, onboardingDismissed: s.onboardingDismissed === true };
  }

  /** Unverschlüsseltes Backup-Paket (intern und für Tests); für Anwender: createProtectedBackup. */
  async createBackup(): Promise<CreatedBackup> {
    const b = await createBackup(this.ws, { forgeVersion: this.svc.options.forgeVersion, ...(this.svc.options.blobs ? { blobs: this.svc.options.blobs } : {}) });
    await updateWorkspaceSettings(this.ws, { lastBackupAt: b.manifest.createdAt });
    return b;
  }

  // ================= Backup-Schutz (Stufe F3, ADR-0029) =================

  /** Schutz-Einstellung des Arbeitsbereichs. Beim Schlüssel wird nur der öffentliche Teil gespeichert, beim Passwort nichts. */
  async backupProtection(): Promise<BackupProtectionSetting> {
    const s = await getWorkspaceSettings(this.ws);
    const p = s.backupProtection as BackupProtectionSetting | undefined;
    if (p?.kind === 'key' && typeof p.recipient === 'string' && isRecipient(p.recipient)) return { kind: 'key', recipient: p.recipient };
    if (p?.kind === 'passphrase') return { kind: 'passphrase' };
    return { kind: 'none' };
  }

  /**
   * Schutz einschalten/ändern (nur Designer). Mit Probe: Passwort zweimal; Schlüssel muss wieder eingefügt werden –
   * gespeichert wird nur der daraus abgeleitete öffentliche Teil.
   */
  async setBackupProtection(input: { kind: 'none' } | { kind: 'passphrase'; passphrase: string; repeat: string } | { kind: 'key'; identity: string }): Promise<Result<BackupProtectionSetting>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    let setting: BackupProtectionSetting;
    if (input.kind === 'passphrase') {
      const problems = passphraseProblems(input.passphrase);
      if (problems.length) return err(forgeError('backup.passphrase_weak', `Passwort zu schwach: ${problems.join(', ')}`));
      if (input.passphrase !== input.repeat) return err(forgeError('backup.passphrase_mismatch', 'Die beiden Eingaben stimmen nicht überein'));
      setting = { kind: 'passphrase' };
    } else if (input.kind === 'key') {
      const r = await recipientOf(input.identity);
      if (!r.ok) return r;
      setting = { kind: 'key', recipient: r.value };
    } else setting = { kind: 'none' };
    await updateWorkspaceSettings(this.ws, { backupProtection: setting });
    return ok(setting);
  }

  /** Erzeugt ein neues Schlüsselpaar zum Aufbewahren (nicht gespeichert; erst setBackupProtection mit Probe aktiviert). */
  async newBackupKey(): Promise<{ identity: string; recipient: string }> {
    return generateBackupKey();
  }

  /** Backup gemäß Schutz-Einstellung; bei Passwortschutz muss das Passwort übergeben werden. */
  async createProtectedBackup(opts: { passphrase?: string } = {}): Promise<Result<CreatedBackup & { encrypted: 'none' | 'passphrase' | 'key' }>> {
    const p = await this.backupProtection();
    if (p.kind === 'passphrase' && !opts.passphrase) return err(forgeError('backup.passphrase_required', 'Für dieses Backup wird ein Passwort benötigt'));
    const b = await this.createBackup();
    if (p.kind === 'none') return ok({ ...b, encrypted: 'none' });
    const enc = await encryptBackup(b.bytes, p.kind === 'key' ? { kind: 'key', recipient: p.recipient } : { kind: 'passphrase', passphrase: opts.passphrase! });
    if (!enc.ok) return enc;
    return ok({ ...b, bytes: enc.value, fileName: b.fileName.replace(/\.forgebackup$/, ENCRYPTED_BACKUP_EXTENSION), encrypted: p.kind });
  }

  /**
   * Die geöffnete Datenbank als einzelne SQLite-Datei (ADR-0064) – lesbar mit jedem SQLite-Werkzeug. Mit allen Dateien
   * (Anhänge, Bilder) in der Tabelle `_forge_blob_content` (ADR-0065), damit die Datei wirklich alles enthält.
   * Unverschlüsselt; deshalb abgelehnt, solange Backup-Schutz eingeschaltet ist (sonst ließe er sich umgehen).
   */
  async exportSqlite(): Promise<Result<{ bytes: Uint8Array; fileName: string; blobCount: number; missingBlobs: number }>> {
    const p = await this.backupProtection();
    if (p.kind !== 'none') return err(forgeError('backup.sqlite_protected', 'Backup-Schutz ist eingeschaltet – eine SQLite-Datei wäre ungeschützt. Bitte „Speichern unter …“ (geschütztes Backup) verwenden.'));
    const snap = await this.ws.storage.snapshot();
    const metas = await this.ws.storage.transaction(listBlobMeta, 'read');
    const store = this.svc.options.blobs;
    const items: { sha256: string; bytes: Uint8Array }[] = [];
    let missingBlobs = 0;
    for (const m of metas) {
      const bytes = store ? await store.get(m.sha256) : null;
      if (bytes) items.push({ sha256: m.sha256, bytes });
      else missingBlobs++;
    }
    let bytes = snap;
    if (items.length) {
      // Einbetten in einer Kopie – die geöffnete Datenbank bleibt unverändert
      const temp = await this.svc.options.openTempStorage();
      try {
        await temp.restore(snap);
        await temp.transaction((tx) => writeEmbeddedBlobs(tx, items));
        bytes = await temp.snapshot();
      } finally {
        await temp.close();
      }
    }
    const stamp = this.ws.nowIso().slice(0, 19).replace(/[:T]/g, '-');
    const slug = this.ws.name.toLocaleLowerCase('de-DE').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'datenbank';
    return ok({ bytes, fileName: `cuong-${slug}-${stamp}.sqlite3`, blobCount: items.length, missingBlobs });
  }

  /**
   * Prüft ein Backup. Verschlüsselte Dateien: ohne passendes Geheimnis `needsSecret`, mit Geheimnis wird entschlüsselt
   * und das enthaltene Paket wie gewohnt geprüft.
   */
  async verifyBackup(bytes: Uint8Array, secret?: BackupSecret): Promise<BackupVerification & { needsSecret?: 'passphrase' | 'key'; encrypted?: boolean }> {
    // Einzelne SQLite-Datei (ADR-0064): eigene Prüfung ohne Manifest; fremde SQLite-Dateien werden abgelehnt
    if (looksLikeSqlite(bytes)) return verifySqlite(bytes, { openTempStorage: this.svc.options.openTempStorage });
    const need = requiredSecret(bytes);
    if (need === 'none') return verifyBackup(bytes, { openTempStorage: this.svc.options.openTempStorage });
    if (!secret) return { ok: false, errors: [need === 'key' ? 'Dieses Backup ist verschlüsselt – bitte den Backup-Schlüssel angeben' : 'Dieses Backup ist verschlüsselt – bitte das Passwort angeben'], warnings: [], needsSecret: need, encrypted: true };
    const plain = await decryptBackup(bytes, secret);
    if (!plain.ok) return { ok: false, errors: [plain.error.message], warnings: [], needsSecret: need, encrypted: true };
    return { ...(await verifyBackup(plain.value, { openTempStorage: this.svc.options.openTempStorage })), encrypted: true };
  }

  /**
   * Ersetzt den Workspace durch eine GEPRÜFTE SQLite-Datei (aus verifyBackup). Vorher wird der aktuelle Stand
   * als Backup erzeugt und zurückgegeben. Nur für `designer` (ersetzt alles inkl. Struktur).
   */
  async restoreVerified(sqlite: Uint8Array, blobs: Record<string, Uint8Array> = {}, opts: { passphrase?: string } = {}): Promise<Result<{ preRestore: CreatedBackup }>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    // Der bisherige Stand wird mit derselben Schutz-Einstellung gesichert (nie ungeschützt, wenn Schutz eingeschaltet ist)
    const pre = await this.createProtectedBackup(opts);
    if (!pre.ok) return pre;
    const preRestore = pre.value;
    // Dateien zuerst ablegen (unveränderlich, inhaltsadressiert – schadet nie), dann die Datenbank ersetzen.
    if (this.svc.options.blobs) {
      for (const [sha, bytes] of Object.entries(blobs)) {
        const r = await this.svc.options.blobs.put(bytes);
        if (r.sha256 !== sha) return err(forgeError('backup.blob', `Datei im Backup beschädigt: ${sha}`));
      }
    }
    await this.ws.storage.restore(sqlite);
    await this.svc.reopen(this.ws.storage);
    const hlc = this.ws.hlc.now();
    this.svc.emit([{ eventVersion: 1, opId: this.ws.uuid.next(), cursor: '', hlc, txId: '', actor: this.session.actor, origin: this.session.origin, type: 'workspace.restored' }]);
    return ok({ preRestore });
  }

  async storageInfo(): Promise<{ sizeBytes: number; persistent: boolean; vfs?: string; journalEntries: number }> {
    const si = await this.ws.storage.info();
    const n = await this.ws.storage.transaction(journalCount, 'read');
    return { sizeBytes: si.sizeBytes, persistent: si.persistent, ...(si.vfs ? { vfs: si.vfs } : {}), journalEntries: n };
  }

  /** CSV der lebenden Datensätze einer Tabelle (Sicherheitskonzept T6). */
  /**
   * CSV-Export: ganze Tabelle, aktuelle Ansicht oder markierte Einträge (Stufe E7). Verknüpfungen mit Namen;
   * optional mit Spalte „ID“ zum Wiedereinlesen.
   */
  async exportCsv(appId: string, tableId: string, opts: { query?: QuerySpec; recordIds?: string[]; idColumn?: boolean; locale?: string } = {}): Promise<{ text: string; fileName: string }> {
    const model = await this.svc.model(appId);
    const tm = requireTable(model, opts.query?.tableId ?? tableId);
    const only = opts.recordIds ? new Set(opts.recordIds) : null;
    const records = (await this.allRecords(model, tm, opts.query)).filter((r) => !only || only.has(r.id));
    const labels: Record<string, Record<string, string>> = {};
    await this.ws.storage.transaction(async (tx) => {
      for (const rel of [...model.relations.values()].filter((r) => r.from.tableId === tm.table.id)) {
        const target = model.tables.get(rel.to.tableId);
        const ids = [...new Set(records.flatMap((r) => { const v = r.values[rel.from.fieldId]; return typeof v === 'string' ? [v] : Array.isArray(v) ? (v as string[]) : []; }))];
        if (target && ids.length) labels[rel.from.fieldId] = await recordLabels(tx, target, ids);
      }
    }, 'read');
    return { text: toCsv(tm, records, { locale: opts.locale ?? 'de-DE', labels, ...(opts.idColumn ? { idColumn: true } : {}) }), fileName: `${tm.table.key}-${this.ws.nowIso().slice(0, 10)}.csv` };
  }

  /**
   * CSV-Import (Stufe E7): Datei lesen, Spalten den Feldern zuordnen, dann derselbe Plan wie beim JSON-Import
   * (Vorschau, Modi, Zuordnung, eine Transaktion). Spalten ohne passendes Feld werden ignoriert und gemeldet.
   */
  async importCsv(appId: string, tableId: string, bytes: Uint8Array, opts: Omit<ImportOptions, 'target'> & { dryRun?: boolean; confirmRemove?: boolean; zoneOffsetMinutes?: number }): Promise<Result<Awaited<ReturnType<SessionService['importData']>> extends Result<infer T> ? T & { ignoredColumns: string[] } : never>> {
    if (bytes.length > MAX_CSV_BYTES) return err(forgeError('import.format', `Die Datei ist größer als ${MAX_CSV_BYTES / 1024 / 1024} MB`));
    const table = requireTable(await this.svc.model(appId), tableId).table;
    const rows = csvToRows(table, parseCsv(csvText(bytes)), { zoneOffsetMinutes: opts.zoneOffsetMinutes ?? 0 });
    if (!rows.ok) return rows;
    const r = await this.importData(appId, rows.value.rows.map((x) => ({ ...(x.id ? { id: x.id } : {}), ...x.values })), { ...opts, target: tableId });
    return r.ok ? ok({ ...r.value, ignoredColumns: rows.value.unknown }) : r;
  }

  // ================= JSON-Export und -Import (Stufe E5, ADR-0044) =================

  /** Alle Einträge einer Abfrage (seitenweise, mit berechneten Formeln). */
  private async allRecords(model: AppModel, tm: TableModel, spec?: QuerySpec): Promise<RecordData[]> {
    const out: RecordData[] = [];
    const base: QuerySpec = spec ?? { tableId: tm.table.id, orderBy: [{ fieldId: tm.table.primaryFieldId, dir: 'asc' }] };
    const where = base.where ? resolveRelativeDates(base.where, this.today()) : undefined;
    // Große Seiten: OFFSET wird mit jeder Seite teurer (Stufe S1, Lasttest)
    const PAGE_ALL = 5000;
    for (let offset = 0; offset < 500_000; offset += PAGE_ALL) {
      const page = await this.ws.storage.transaction(async (tx) => {
        const r = await runQuery(tx, tm, { ...base, ...(where ? { where } : {}), scope: 'alive', limit: PAGE_ALL, offset });
        return computeFormulas(tx, model, tm, r.records, this.today());
      }, 'read');
      out.push(...page);
      if (page.length < PAGE_ALL) break;
    }
    return out;
  }

  /**
   * Verknüpfungen im Import dürfen statt der ID den Namen des Ziels enthalten (CSV, Listen aus anderen Werkzeugen):
   * eindeutige Namen werden durch die ID ersetzt (in `rows`), fehlende oder mehrdeutige als Fehler je Zeile gemeldet.
   */
  private async resolveReferenceNames(model: AppModel, t: TableDef, rows: { values: Record<string, unknown> }[]): Promise<{ row: number; message: string }[]> {
    const errors: { row: number; message: string }[] = [];
    const looksLikeId = (x: string): boolean => isUuidV7(x);
    for (const rel of [...model.relations.values()].filter((r) => r.from.tableId === t.id)) {
      const f = t.fields.find((x) => x.id === rel.from.fieldId && !x.archived);
      const target = model.tables.get(rel.to.tableId);
      if (!f || !target) continue;
      const keyOf = (values: Record<string, unknown>) => Object.keys(values).find((k) => findBridgeField(t, k)?.id === f.id);
      // n:m (ADR-0057): Liste oder durch Komma/Semikolon getrennter Text (z. B. aus CSV)
      const multi = f.options?.multiple === true;
      const wanted = rows.some((r) => {
        const k = keyOf(r.values);
        const v = k === undefined ? undefined : r.values[k];
        return (typeof v === 'string' && v !== '') || (multi && Array.isArray(v) && v.length > 0);
      });
      if (!wanted) continue;
      const { ids, byName } = await this.ws.storage.transaction(async (tx) => {
        const alive = (await listRecordsForExport(tx, target)).filter((r) => !r.deletedAt).map((r) => r.id);
        const labels = await recordLabels(tx, target, alive);
        const byName = new Map<string, string[]>();
        for (const id of alive) {
          const n = (labels[id] ?? '').trim().toLowerCase();
          if (n) byName.set(n, [...(byName.get(n) ?? []), id]);
        }
        return { ids: new Set(alive), byName };
      }, 'read');
      // IDs (auch von Einträgen, die derselbe Import erst anlegt) bleiben; nur Namen werden aufgelöst
      const resolve = (v: string, row: number): string | null => {
        if (ids.has(v) || looksLikeId(v)) return v;
        const hits = byName.get(v.trim().toLowerCase()) ?? [];
        if (hits.length === 1) return hits[0]!;
        errors.push({ row, message: `„${f.label}“: ${hits.length ? `„${v.slice(0, 60)}“ ist in „${target.table.name}“ nicht eindeutig` : `„${v.slice(0, 60)}“ gibt es in „${target.table.name}“ nicht`}` });
        return null;
      };
      rows.forEach((r, i) => {
        const k = keyOf(r.values);
        const v = k === undefined ? undefined : r.values[k];
        if (multi && (typeof v === 'string' || Array.isArray(v))) {
          const parts = (typeof v === 'string' ? v.split(/[;,\n]/) : v).map((x) => String(x).trim()).filter(Boolean);
          const out = parts.map((p) => resolve(p, i + 1));
          if (out.every((x) => x !== null)) r.values[k!] = out;
          return;
        }
        if (typeof v !== 'string' || !v) return;
        const id = resolve(v, i + 1);
        if (id !== null) r.values[k!] = id;
      });
    }
    return errors;
  }

  /**
   * Daten als JSON (Format „forge.data“): ganze App, eine Tabelle oder die aktuelle Ansicht (Abfrage mit Filter, Suche, Sortierung).
   * Werte wie in der Datenbrücke – nach Feldschlüssel, Auswahl als Bezeichnung, Beträge als exakter Text.
   */
  async exportData(appId: string, opts: { tableId?: string; query?: QuerySpec; recordIds?: string[] } = {}): Promise<{ text: string; fileName: string }> {
    const model = await this.svc.model(appId);
    const tables = opts.query ? [requireTable(model, opts.query.tableId)] : opts.tableId ? [requireTable(model, opts.tableId)] : [...model.tables.values()].filter((tm) => !tm.table.archived);
    const data: { table: TableDef; records: RecordData[] }[] = [];
    const only = opts.recordIds ? new Set(opts.recordIds) : null;
    for (const tm of tables) data.push({ table: tm.table, records: (await this.allRecords(model, tm, opts.query)).filter((r) => !only || only.has(r.id)) });
    const file = buildDataFile(model.def, data, this.ws.nowIso());
    const name = tables.length === 1 ? `${model.def.app.key}-${tables[0]!.table.key}` : model.def.app.key;
    return { text: `${JSON.stringify(file, null, 2)}\n`, fileName: `${name}-${this.ws.nowIso().slice(0, 10)}.forgedata.json` };
  }

  /** Verknüpfungsnamen der Einträge einer Tabelle (für Anzeigewerte wie im CSV-Export). */
  private async referenceLabels(model: AppModel, tm: TableModel, records: readonly RecordData[]): Promise<Record<string, Record<string, string>>> {
    const labels: Record<string, Record<string, string>> = {};
    await this.ws.storage.transaction(async (tx) => {
      for (const rel of [...model.relations.values()].filter((r) => r.from.tableId === tm.table.id)) {
        const target = model.tables.get(rel.to.tableId);
        const ids = [...new Set(records.flatMap((r) => { const v = r.values[rel.from.fieldId]; return typeof v === 'string' ? [v] : Array.isArray(v) ? (v as string[]) : []; }))];
        if (target && ids.length) labels[rel.from.fieldId] = await recordLabels(tx, target, ids);
      }
    }, 'read');
    return labels;
  }

  /** Vorschau des SharePoint-Pakets (ADR-0095): Listen, Spalten und Unterschiede – ohne Daten. */
  async sharePointPlan(appId: string): Promise<SpSchema> {
    return sharePointSchema(await this.svc.model(appId), this.ws.nowIso());
  }

  /**
   * SharePoint-Paket (ADR-0095): ZIP mit schema.json, einer CSV je Tabelle, Anlagen, README und dem festen Skript
   * Import-CuongOs.ps1 (PnP.PowerShell). CUONG OS selbst spricht nicht mit SharePoint; der Anwender führt das Skript mit eigener Anmeldung aus.
   */
  async exportSharePoint(appId: string): Promise<{ bytes: Uint8Array; fileName: string; lists: number; records: number; files: number; missingFiles: number; losses: number }> {
    const model = await this.svc.model(appId);
    const schema = sharePointSchema(model, this.ws.nowIso());
    const enc = new TextEncoder();
    const out: Record<string, Uint8Array> = {};
    let records = 0;
    let truncated = 0;
    const blobs = new Map<string, string>();
    for (const list of schema.lists) {
      const tm = requireTable(model, list.tableId);
      const rows = await this.allRecords(model, tm);
      const r = sharePointRows(list, tm, rows, await this.referenceLabels(model, tm, rows));
      out[list.csv] = enc.encode(r.csv);
      records += rows.length;
      truncated += r.truncated;
      for (const [path, sha] of r.files) blobs.set(path, sha);
    }
    let files = 0;
    let missingFiles = 0;
    for (const [path, sha] of blobs) {
      const bytes = await this.getFile(sha);
      if (bytes) {
        out[path] = bytes;
        files++;
      } else missingFiles++;
    }
    out['schema.json'] = enc.encode(`${JSON.stringify(schema, null, 2)}\n`);
    out['README.md'] = enc.encode(sharePointReadme(schema, { records, files, missingFiles, truncated }));
    out['Import-CuongOs.ps1'] = enc.encode('\ufeff' + SHAREPOINT_SCRIPT.replace(/\r?\n/g, '\r\n'));
    return { bytes: zip(out), fileName: `${model.def.app.key}-sharepoint-${this.ws.nowIso().slice(0, 10)}.zip`, lists: schema.lists.length, records, files, missingFiles, losses: schema.losses.length };
  }

  /**
   * Daten aus JSON importieren – erst planen (Vorschau), dann alles in EINER Transaktion: neue Einträge, Änderungen und
   * (Modus „sync“) Papierkorb für fehlende. Mit Fehlern wird nichts ausgeführt. Als Ganzes per Rückgängig umkehrbar.
   */
  async importData(appId: string, input: unknown, opts: ImportOptions & { dryRun?: boolean; confirmRemove?: boolean }): Promise<Result<{ executed: boolean; txId?: string; tables: (Omit<TablePlan, 'create' | 'update' | 'remove'> & { create: number; update: number; remove: number; removeSample: string[] })[] }>> {
    if (!['add', 'upsert', 'sync'].includes(opts.mode)) return err(forgeError('import.mode', 'Unbekannter Importmodus'));
    const parsed = parseImport(input);
    if (!parsed.ok) return parsed;
    const model = await this.svc.model(appId);
    const plans: { tm: TableModel; plan: TablePlan }[] = [];
    for (const t of parsed.value.tables) {
      const ref = t.ref ?? opts.target;
      const table = ref ? resolveImportTable(model.def, ref) : undefined;
      if (!table) return err(forgeError('import.table', t.ref ? `Tabelle „${t.name}“ gibt es in „${model.def.app.name}“ nicht` : 'Bitte eine Zieltabelle wählen'));
      const tm = requireTable(model, table.id);
      const all = await this.ws.storage.transaction((tx) => listRecordsForExport(tx, tm), 'read');
      const refErrors = await this.resolveReferenceNames(model, table, t.rows);
      const plan = planTableImport(table, all.filter((r) => !r.deletedAt), t.rows, { mode: opts.mode, match: opts.match?.[table.id] ?? opts.match?.[table.key] ?? 'id', writable: (fid) => tm.fields.get(fid)?.writable === true });
      // IDs aus der Datei nur übernehmen, wenn sie gültig und hier unbenutzt sind (auch nicht im Papierkorb)
      const used = new Set(all.map((r) => r.id));
      for (const c of plan.create) if (c.id && (!isUuidV7(c.id) || used.has(c.id))) delete c.id;
      // Fachliche Prüfung wie bei jedem Command
      for (const c of plan.create) {
        const issues = validateValues(tm, withDefaults(tm, c.values), 'create');
        if (issues.length) plan.errors.push({ row: c.row, message: issues.map((i) => `${tm.fields.get(i.fieldId)?.field.label ?? i.fieldId}: ${i.message}`).join('; ') });
      }
      for (const u of plan.update) {
        const issues = validateValues(tm, u.patch, 'update');
        if (issues.length) plan.errors.push({ row: u.row, message: issues.map((i) => `${tm.fields.get(i.fieldId)?.field.label ?? i.fieldId}: ${i.message}`).join('; ') });
      }
      plan.errors.push(...refErrors.filter((e) => !plan.errors.some((x) => x.row === e.row)));
      plan.errors.sort((a, b) => a.row - b.row);
      plans.push({ tm, plan });
    }
    const summary = plans.map(({ plan }) => ({
      tableId: plan.tableId,
      name: plan.name,
      create: plan.create.length,
      update: plan.update.length,
      remove: plan.remove.length,
      removeSample: plan.remove.slice(0, 10).map((r) => r.label),
      skipped: plan.skipped,
      unchanged: plan.unchanged,
      errors: plan.errors.slice(0, 100),
    }));
    const removes = plans.reduce((n, p) => n + p.plan.remove.length, 0);
    if (opts.dryRun || plans.some((p) => p.plan.errors.length)) return ok({ executed: false, tables: summary });
    if (removes && !opts.confirmRemove) return err(forgeError('command.confirm', `Der Abgleich legt ${removes} Einträge in den Papierkorb – bitte ausdrücklich bestätigen`));
    if (!plans.some((p) => p.plan.create.length || p.plan.update.length || p.plan.remove.length)) return ok({ executed: true, tables: summary });
    const txId = this.ws.uuid.next();
    const r = await inWriteTransaction(
      this.ws,
      this.session.actor,
      async (tx, ctx) => {
        // Zieltabellen von Verknüpfungen zuerst
        const order = [...plans].sort((a, b) => Number([...model.relations.values()].some((rel) => rel.from.tableId === a.tm.table.id && rel.to.tableId === b.tm.table.id)) - Number([...model.relations.values()].some((rel) => rel.from.tableId === b.tm.table.id && rel.to.tableId === a.tm.table.id)));
        for (const { tm, plan } of order) {
          for (const c of plan.create) await createRecord(tx, ctx, tm, withDefaults(tm, c.values), { reload: false, ...(c.id ? { id: c.id } : {}) });
          for (const u of plan.update) await updateRecord(tx, ctx, tm, u.id, u.patch, u.version);
        }
        for (const { tm, plan } of order) for (const d of plan.remove) await deleteWithReferences(tx, ctx, model, tm, d.id, new Set());
      },
      plans.length === 1 ? plans[0]!.tm : undefined,
      { txId },
    );
    if (!r.ok) return r;
    await this.svc.emitTx(txId, 'import');
    return ok({ executed: true, txId, tables: summary });
  }

  /**
   * Mehrfachbearbeitung (Stufe M1, ADR-0050): markierte Einträge einer Tabelle gemeinsam ändern – ein Feld setzen oder leeren,
   * in den Papierkorb legen oder wiederherstellen. Erst Vorschau (dryRun), dann EINE Transaktion → als Ganzes rückgängig.
   * Prüfung wie bei jedem Command; Löschregeln der Verknüpfungen gelten.
   */
  async bulkEdit(appId: string, tableId: string, recordIds: readonly string[], op: BulkOp, opts: { dryRun?: boolean } = {}): Promise<Result<BulkResult>> {
    if (!recordIds.length) return err(forgeError('bulk.empty', 'Keine Einträge markiert'));
    if (recordIds.length > MAX_BULK) return err(forgeError('bulk.too_many', `Höchstens ${MAX_BULK.toLocaleString('de-DE')} Einträge auf einmal`));
    if (!['set', 'trash', 'restore'].includes(op.kind)) return err(forgeError('bulk.op', 'Unbekannte Mehrfachaktion'));
    const model = await this.svc.model(appId);
    const tm = requireTable(model, tableId);
    const ids = [...new Set(recordIds)];
    let patch: FieldValues | null = null;
    if (op.kind === 'set') {
      const m = tm.fields.get(op.fieldId);
      if (!m) return err(forgeError('bulk.field', 'Unbekanntes Feld'));
      patch = { [op.fieldId]: op.value } as FieldValues;
      const issues = validateValues(tm, patch, 'update');
      if (issues.length) return err(forgeError('bulk.invalid', `${m.field.label}: ${issues.map((i) => i.message).join('; ')}`, { details: { fieldId: op.fieldId } }));
      if (m.field.unique && op.value !== null && ids.length > 1) return err(forgeError('bulk.unique', `„${m.field.label}“ ist eindeutig – mehrere Einträge können nicht denselben Wert bekommen`, { details: { fieldId: op.fieldId } }));
    }
    const selected = new Set(ids);
    const plan = await this.ws.storage.transaction(async (tx) => {
      const change: RecordData[] = [];
      const errors: { recordId: string; label: string; message: string }[] = [];
      let unchanged = 0;
      let skipped = 0;
      const labels = await recordLabels(tx, tm, ids);
      for (const id of ids) {
        const r = await getRecord(tx, tm, id, { includeDeleted: true });
        const alive = !!r && r.deletedAt === null;
        if (!r || (op.kind === 'restore' ? alive : !alive)) {
          skipped++;
          continue;
        }
        if (op.kind === 'set') {
          const m = tm.fields.get(op.fieldId)!;
          const same = JSON.stringify(m.module.toJson((r.values[op.fieldId] ?? null) as never, m.spec)) === JSON.stringify(m.module.toJson(op.value as never, m.spec));
          if (same) {
            unchanged++;
            continue;
          }
        }
        if (op.kind === 'trash') {
          // Löschregel „verhindern“: Verweise von Einträgen, die nicht selbst mit in den Papierkorb gehen
          const blocking = (await findIncoming(tx, model, tm.table.id, id)).filter((inc) => inc.onDelete === 'restrict' && inc.ids.some((x) => !(inc.tm.table.id === tm.table.id && selected.has(x))));
          if (blocking.length) {
            const b = blocking[0]!;
            errors.push({ recordId: id, label: labels[id] ?? id, message: `wird noch von ${b.ids.length} ${b.ids.length === 1 ? 'Eintrag' : 'Einträgen'} in „${b.tm.table.name}“ verwendet` });
            continue;
          }
        }
        change.push(r);
      }
      return { change, errors, unchanged, skipped, labels };
    }, 'read');
    const summary: BulkResult = {
      executed: false,
      total: ids.length,
      change: plan.change.length,
      unchanged: plan.unchanged,
      skipped: plan.skipped,
      errors: plan.errors.slice(0, 100),
      sample: plan.change.slice(0, 10).map((r) => plan.labels[r.id] ?? r.id),
    };
    if (opts.dryRun || plan.errors.length || !plan.change.length) return ok(summary);
    const txId = this.ws.uuid.next();
    const r = await inWriteTransaction(
      this.ws,
      this.session.actor,
      async (tx, ctx) => {
        const visited = new Set<string>();
        for (const rec of plan.change) {
          if (op.kind === 'set') await updateRecord(tx, ctx, tm, rec.id, patch!, rec.version);
          else if (op.kind === 'restore') await restoreRecord(tx, ctx, tm, rec.id);
          else if (!visited.has(`${tm.table.id}:${rec.id}`)) await deleteWithReferences(tx, ctx, model, tm, rec.id, visited);
        }
      },
      tm,
      { txId },
    );
    if (!r.ok) return r;
    await this.svc.emitTx(txId, this.session.origin);
    return ok({ ...summary, executed: true, txId });
  }

  /**
   * Markdown-Export (Stufe E6): ganze App, Tabelle, aktuelle Ansicht (Abfrage), markierte oder einzelne Einträge –
   * als Tabelle oder Abschnitt je Eintrag, optional mit YAML-Kopf. Nur lesend.
   */
  async exportMarkdown(appId: string, opts: { tableId?: string; query?: QuerySpec; recordIds?: string[]; columns?: string[]; layout: MarkdownLayout; frontmatter?: boolean; title?: string }): Promise<{ text: string; fileName: string }> {
    const model = await this.svc.model(appId);
    const tableId = opts.query?.tableId ?? opts.tableId;
    const tms = tableId ? [requireTable(model, tableId)] : [...model.tables.values()].filter((tm) => !tm.table.archived);
    const parts: { table: TableDef; records: RecordData[]; fields?: TableDef['fields'] }[] = [];
    for (const tm of tms) {
      let records: RecordData[];
      if (opts.recordIds) {
        const wanted = opts.recordIds.slice(0, 5000);
        records = (await Promise.all(wanted.map((id) => this.getRecord(appId, tm.table.id, id)))).filter((r): r is RecordData => !!r && !r.deletedAt);
      } else records = await this.allRecords(model, tm, opts.query);
      const cols = tms.length === 1 && opts.columns?.length ? opts.columns.map((id) => tm.table.fields.find((f) => f.id === id && !f.archived)).filter((f): f is TableDef['fields'][number] => !!f) : undefined;
      if (cols && !cols.some((f) => f.id === tm.table.primaryFieldId)) cols.unshift(tm.table.fields.find((f) => f.id === tm.table.primaryFieldId)!);
      parts.push({ table: tm.table, records, ...(cols ? { fields: cols } : {}) });
    }
    // Namen verknüpfter Einträge
    const labels: Record<string, Record<string, string>> = {};
    await this.ws.storage.transaction(async (tx) => {
      for (const p of parts)
        for (const f of (p.fields ?? p.table.fields).filter((x) => x.type === 'reference' && !x.archived)) {
          const rel = [...model.relations.values()].find((r) => r.from.tableId === p.table.id && r.from.fieldId === f.id);
          const target = rel ? model.tables.get(rel.to.tableId) : undefined;
          const ids = [...new Set(p.records.flatMap((r) => { const v = r.values[f.id]; return typeof v === 'string' ? [v] : Array.isArray(v) ? (v as string[]) : []; }))];
          if (target && ids.length) labels[f.id] = { ...(labels[f.id] ?? {}), ...(await recordLabels(tx, target, ids)) };
        }
    }, 'read');
    const single = opts.recordIds?.length === 1 && parts[0]?.records.length === 1 ? parts[0] : null;
    const primaryOf = (t: TableDef, r: RecordData) => String(r.values[t.primaryFieldId] ?? '').trim();
    const title = opts.title?.trim() || (single ? primaryOf(single.table, single.records[0]!) || single.table.name : parts.length === 1 ? `${model.def.app.name} – ${parts[0]!.table.name}` : model.def.app.name);
    const text = toMarkdown(parts, { layout: opts.layout, frontmatter: !!opts.frontmatter, title, app: { key: model.def.app.key, name: model.def.app.name }, exportedAt: this.ws.nowIso(), labels });
    const slug = (s: string) => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'export';
    return { text, fileName: `${slug(title)}.md` };
  }

  // ================= Seiten als Markdown-Dokument (ADR-0063) =================

  private docLayout(model: AppModel, tableId: string): { tm: TableModel; layout: DocumentLayout } {
    const tm = requireTable(model, tableId);
    const layout = documentLayout(tm.table, (f) => tm.fields.get(f.id)?.writable === true);
    if (!layout) throw new Error(`„${tm.table.name}“ hat kein Markdown-Feld oder kein Textfeld als Titel`);
    return { tm, layout };
  }

  /** Notiz-Layout für den Ordner-Austausch (ADR-0067): auch Tabellen ohne Markdown-Feld. */
  private noteLayoutOf(model: AppModel, tableId: string): { tm: TableModel; layout: NoteLayout } {
    const tm = requireTable(model, tableId);
    const layout = noteLayout(tm.table, (f) => tm.fields.get(f.id)?.writable === true);
    if (!layout) throw new Error(`„${tm.table.name}“ hat kein Textfeld als Titel`);
    return { tm, layout };
  }

  /** Feld für Unterordner: Text, Einfachauswahl oder einfache Verknüpfung unter den Eigenschaften. */
  private folderFieldOf(layout: NoteLayout, fieldId: string | undefined): Result<NoteLayout['props'][number] | null> {
    if (!fieldId) return ok(null);
    const f = layout.props.find((x) => x.id === fieldId);
    if (!f || !(f.type === 'text' || f.type === 'single_select' || (f.type === 'reference' && f.options?.multiple !== true)))
      return err(forgeError('document.folder_field', 'Unterordner nur nach einem Text-, Auswahl- oder einfachen Verknüpfungsfeld'));
    return ok(f);
  }

  /** Werte nach Feldschlüssel für Dokumente; Verknüpfungen mit dem Namen des Ziels. */
  private async documentValues(model: AppModel, tm: TableModel, layout: NoteLayout, records: RecordData[]): Promise<Record<string, unknown>[]> {
    const out = records.map((r) => ({ ...toBridgeRecord(tm.table, r).values }));
    await this.ws.storage.transaction(async (tx) => {
      for (const f of layout.props.filter((x) => x.type === 'reference')) {
        const target = tm.fields.get(f.id)?.relation ? model.tables.get(tm.fields.get(f.id)!.relation!.to.tableId) : undefined;
        const ids = [...new Set(records.flatMap((r) => { const v = r.values[f.id]; return typeof v === 'string' ? [v] : Array.isArray(v) ? (v as string[]) : []; }))];
        if (!target || !ids.length) continue;
        const labels = await recordLabels(tx, target, ids);
        records.forEach((r, i) => {
          const v = r.values[f.id];
          if (typeof v === 'string') out[i]![f.key] = labels[v] || v;
          else if (Array.isArray(v)) out[i]![f.key] = (v as string[]).map((id) => labels[id] || id);
        });
      }
    }, 'read');
    return out;
  }

  /** Seite als Markdown-Dokument; ohne Eintrag eine leere Seite (optional vorbelegt, z. B. Titel oder Kanban-Spalte). */
  async getDocument(appId: string, tableId: string, recordId?: string, prefill: FieldValues = {}): Promise<Result<{ text: string; version: number | null }>> {
    const model = await this.svc.model(appId);
    const { tm, layout } = this.docLayout(model, tableId);
    if (!recordId) {
      const blank: RecordData = { id: '', version: 0, createdAt: '', updatedAt: '', deletedAt: null, hlc: '', values: { ...prefill } };
      const [values] = await this.documentValues(model, tm, layout, [blank]);
      return ok({ text: toDocument(layout, { ...values, [layout.title.key]: values![layout.title.key] ?? '' }), version: null });
    }
    const r = await this.getRecord(appId, tableId, recordId);
    if (!r || r.deletedAt) return err(forgeError('record.not_found', 'Seite nicht gefunden'));
    const [values] = await this.documentValues(model, tm, layout, [r]);
    return ok({ text: toDocument(layout, values!), version: r.version });
  }

  /**
   * Dokument speichern: Kopf und Überschrift werden zu Feldwerten, der Rest zum Inhalt. Fehlende Eigenschaften werden geleert.
   * `extra` = kanonische Werte von Feldern außerhalb des Dokuments (z. B. Dateien). Ein Command – mit Prüfung, Journal und Rückgängig.
   */
  async saveDocument(appId: string, tableId: string, input: { recordId?: string; expectedVersion?: number; text: string; extra?: FieldValues; clientOpId?: string }): Promise<CommandResult & { ignored?: string[] }> {
    const model = await this.svc.model(appId);
    const { tm, layout } = this.docLayout(model, tableId);
    const parsed = parseDocument(layout, tm.table, String(input.text ?? ''));
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const rows = [{ values: parsed.value.values }];
    const refErrors = await this.resolveReferenceNames(model, tm.table, rows);
    if (refErrors.length) return { ok: false, error: forgeError('document.value', refErrors[0]!.message) };
    const conv = fromBridgeValues(tm.table, rows[0]!.values);
    if (!conv.ok) return { ok: false, error: conv.error };
    const values: Record<string, CanonicalValue | null> = { ...conv.value, ...(input.extra ?? {}) };
    const base = { appId, tableId, ...(input.clientOpId ? { clientOpId: input.clientOpId } : {}) };
    let res: CommandResult;
    if (!input.recordId) res = await this.execute({ ...base, type: 'record.create', values: Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null)) });
    else {
      const current = await this.getRecord(appId, tableId, input.recordId);
      if (!current) return { ok: false, error: forgeError('record.not_found', 'Seite nicht gefunden') };
      const same = (fid: string, v: CanonicalValue | null) => JSON.stringify(tm.fields.get(fid) && v !== null ? fieldType(tm.fields.get(fid)!.field.type).toJson(v, tm.fields.get(fid)!.spec) : v) === JSON.stringify((current.values[fid] ?? null) === null ? null : fieldType(tm.fields.get(fid)!.field.type).toJson(current.values[fid]!, tm.fields.get(fid)!.spec));
      const patch = Object.fromEntries(Object.entries(values).filter(([fid, v]) => !same(fid, v)));
      if (!Object.keys(patch).length) return { ok: true, txId: '', record: current, duplicate: false, ignored: parsed.value.ignored };
      res = await this.execute({ ...base, type: 'record.update', recordId: input.recordId, patch, expectedVersion: input.expectedVersion ?? current.version });
    }
    return res.ok ? { ...res, ignored: parsed.value.ignored } : res;
  }

  /**
   * Alle Einträge als .zip mit einer .md-Datei je Eintrag (Dateiname = Titel, Eintrags-ID im Kopf) – für Obsidian (ADR-0063/0066):
   * Verknüpfungen als [[Name]], Datei- und Bildfelder als Anhänge unter `attachments/`, optional Unterordner nach einem Feld.
   */
  async exportDocuments(appId: string, tableId: string, opts: { folderField?: string } = {}): Promise<{ bytes: Uint8Array; fileName: string; count: number; attachments: number; missingFiles: number }> {
    const model = await this.svc.model(appId);
    const { tm, layout } = this.noteLayoutOf(model, tableId);
    const folder = this.folderFieldOf(layout, opts.folderField);
    if (!folder.ok) throw new Error(folder.error.message);
    const records = await this.allRecords(model, tm);
    const out = await this.noteFiles(model, tm, layout, records, folder.value);
    const slug = (x: string) => x.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'seiten';
    return { bytes: zip(out.files), fileName: `${slug(model.def.app.name)}-${slug(tm.table.name)}-markdown.zip`, count: records.length, attachments: out.attachments, missingFiles: out.missingFiles };
  }

  /**
   * .md-Datei je Eintrag mit Anhängen (für Export und Ordner-Abgleich). `pathOf`: feste Pfade (verbundene Dateien);
   * `taken`: schon belegte Pfade im Ordner (klein geschrieben) – neue Dateien weichen aus; vorhandene Anhänge gleichen Namens werden wiederverwendet.
   */
  private async noteFiles(model: AppModel, tm: TableModel, layout: NoteLayout, records: RecordData[], folder: NoteLayout['props'][number] | null, opts: { pathOf?: ReadonlyMap<string, string>; taken?: ReadonlySet<string> } = {}): Promise<{ files: Record<string, Uint8Array>; pathOf: Map<string, string>; attachments: number; missingFiles: number }> {
    const values = await this.documentValues(model, tm, layout, records);
    const lower = (x: string) => x.toLocaleLowerCase('de-DE');
    const used = new Map<string, Set<string>>();
    for (const p of [...(opts.taken ?? []), ...[...(opts.pathOf?.values() ?? [])].map(lower)]) {
      const i = p.lastIndexOf('/');
      const dir = i >= 0 ? p.slice(0, i) : '';
      if (!used.has(dir)) used.set(dir, new Set());
      used.get(dir)!.add(i >= 0 ? p.slice(i + 1) : p);
    }
    const files: Record<string, Uint8Array> = {};
    const pathOf = new Map<string, string>();
    const enc = new TextEncoder();
    const attachmentBySha = new Map<string, string>();
    const usedAttachments = new Set<string>();
    let missingFiles = 0;
    for (const [i, r] of records.entries()) {
      const attachments: Record<string, string[]> = {};
      for (const f of layout.files ?? []) {
        const refs = (Array.isArray(r.values[f.id]) ? (r.values[f.id] as string[]) : []).map(decodeFileRef).filter((x): x is NonNullable<typeof x> => !!x);
        for (const ref of refs) {
          let path = attachmentBySha.get(ref.sha256);
          if (!path) {
            const clean = safePathPart(cleanFileName(ref.name), 'datei');
            // Im Ordner schon vorhanden (gleicher Name): wiederverwenden – Obsidian findet Anhänge über den Dateinamen
            if (opts.taken?.has(lower(`${ATTACHMENT_DIR}/${clean}`))) path = `${ATTACHMENT_DIR}/${clean}`;
            else {
              const bytes = await this.getFile(ref.sha256);
              if (!bytes) {
                missingFiles++;
                continue;
              }
              // Gleicher Name, anderer Inhalt → „name (2).ext“
              const dot = clean.lastIndexOf('.');
              const [stem, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ''];
              let name = clean;
              for (let n = 2; usedAttachments.has(lower(name)); n++) name = `${stem} (${n})${ext}`;
              path = `${ATTACHMENT_DIR}/${name}`;
              files[path] = bytes;
            }
            usedAttachments.add(lower(path.slice(ATTACHMENT_DIR.length + 1)));
            attachmentBySha.set(ref.sha256, path);
          }
          (attachments[f.key] ??= []).push(path);
        }
      }
      const v = values[i]!;
      let path = opts.pathOf?.get(r.id);
      if (!path) {
        const dirValue = folder ? v[folder.key] : null;
        const dir = typeof dirValue === 'string' && dirValue.trim() ? safePathPart(dirValue, '') : '';
        const set = used.get(lower(dir)) ?? new Set<string>();
        used.set(lower(dir), set);
        const name = documentFileName(String(v[layout.title.key] ?? ''), set);
        path = dir ? `${dir}/${name}` : name;
      }
      pathOf.set(r.id, path);
      files[path] = enc.encode(toDocument(layout, v, { id: r.id, links: true, attachments }));
    }
    return { files, pathOf, attachments: attachmentBySha.size, missingFiles };
  }

  /**
   * .md-Dateien oder .zip (z. B. ein Obsidian-Vault) als Einträge einlesen – mit Vorschau (dryRun), Modus wie beim Import und
   * EINER Transaktion. Zuordnung: Eintrags-ID im Kopf, sonst gleicher Titel; sonst neu. Anhänge aus der .zip kommen in die
   * Datei- und Bildfelder (verlinkt im Kopf oder im Inhalt eingebettet); der Unterordner füllt optional ein Feld (ADR-0067).
   */
  async importDocuments(appId: string, tableId: string, files: { name: string; bytes: Uint8Array }[], opts: { mode: ImportOptions['mode']; dryRun?: boolean; confirmRemove?: boolean; folderField?: string; ids?: Readonly<Record<string, string | null>> }): Promise<Result<DocumentImportResult>> {
    const model = await this.svc.model(appId);
    const { tm, layout } = this.noteLayoutOf(model, tableId);
    const folder = this.folderFieldOf(layout, opts.folderField);
    if (!folder.ok) return folder;
    const docs: { name: string; text: string }[] = [];
    const assets = new Map<string, Uint8Array>();
    const markers = new Set<string>(); // Ordner mit „.obsidian“ = Wurzel eines Vaults
    const dec = new TextDecoder('utf-8');
    const skip = (n: string) => /(^|\/)(__MACOSX|\.obsidian|\.trash)\//.test(n) || /(^|\/)\./.test(n);
    for (const f of files.slice(0, 5000)) {
      if (/\.zip$/i.test(f.name)) {
        let entries: Record<string, Uint8Array>;
        try {
          entries = unzip(f.bytes, 200 * 1024 * 1024);
        } catch (e) {
          return err(forgeError('document.zip', `„${f.name}“ ist kein lesbares ZIP-Archiv (${(e as Error).message})`));
        }
        for (const [n, b] of Object.entries(entries)) {
          const vaultRoot = /^(.*?)\.obsidian\//.exec(n);
          if (vaultRoot) markers.add(vaultRoot[1]!);
          if (skip(n) || n.endsWith('/')) continue;
          if (/\.(md|markdown)$/i.test(n)) docs.push({ name: n, text: dec.decode(b) });
          else if (b.byteLength && b.byteLength <= MAX_FILE_BYTES) assets.set(n, b);
        }
      } else if (/\.(md|markdown|txt)$/i.test(f.name)) docs.push({ name: f.name, text: dec.decode(f.bytes) });
      else if (f.bytes.byteLength && f.bytes.byteLength <= MAX_FILE_BYTES) assets.set(f.name, f.bytes);
    }
    if (!docs.length) return err(forgeError('document.none', 'Keine Markdown-Dateien (.md) gefunden'));
    if (docs.length > 5000) return err(forgeError('document.too_many', 'Höchstens 5000 Dateien auf einmal'));
    docs.sort((a, b) => a.name.localeCompare(b.name, 'de'));
    // Wurzel des Vaults (Ordner mit „.obsidian“, sonst gemeinsamer oberster Ordner, wenn es darunter weitere Ordner gibt)
    // zählt nicht als Unterordner – so bleibt „Projekt/Notiz.md“ aus dem eigenen Export beim Ordner „Projekt“.
    const firstDirs = new Set(docs.map((d) => (d.name.includes('/') ? d.name.split('/')[0] : '')));
    const common = firstDirs.size === 1 && [...firstDirs][0] ? `${[...firstDirs][0]}/` : '';
    const marker = [...markers].sort((a, b) => a.length - b.length)[0];
    const root = marker !== undefined && docs.every((d) => d.name.startsWith(marker)) ? marker : common && docs.some((d) => d.name.split('/').length > 2) ? common : '';
    const dirOf = (name: string) => {
      const rel = name.startsWith(root) ? name.slice(root.length) : name;
      const parts = rel.split('/');
      return parts.length > 1 ? parts[parts.length - 2]! : '';
    };
    // Anhänge finden: Pfad relativ zur Notiz, ab der Wurzel, sonst eindeutiger Dateiname (wie Obsidian)
    const byBase = new Map<string, string[]>();
    for (const n of assets.keys()) {
      const b = (n.split('/').pop() ?? n).toLocaleLowerCase('de-DE');
      byBase.set(b, [...(byBase.get(b) ?? []), n]);
    }
    const findAsset = (link: string, docName: string): string | null => {
      const clean = link.replace(/^\.\//, '').replace(/#.*$/, '');
      const dir = docName.includes('/') ? docName.slice(0, docName.lastIndexOf('/') + 1) : '';
      for (const c of [dir + clean, root + clean, clean]) if (assets.has(c)) return c;
      const hits = byBase.get((clean.split('/').pop() ?? clean).toLocaleLowerCase('de-DE')) ?? [];
      return hits.length === 1 ? hits[0]! : null;
    };
    const all = (await this.ws.storage.transaction((tx) => listRecordsForExport(tx, tm), 'read')).filter((r) => !r.deletedAt);
    const alive = new Map(all.map((r) => [r.id, r]));
    const byTitle = new Map<string, string[]>();
    for (const r of all) {
      const k = normalizeTitle(String(r.values[layout.title.id] ?? ''));
      if (k) byTitle.set(k, [...(byTitle.get(k) ?? []), r.id]);
    }
    const rows: Record<string, unknown>[] = [];
    const ignored = new Set<string>();
    const fileErrors: { file: string; message: string }[] = [];
    const missing = new Set<string>();
    const refFor = new Map<string, string>(); // Pfad → kodierter Dateiverweis
    let attachments = 0;
    const toRef = async (path: string): Promise<Result<string>> => {
      const known = refFor.get(path);
      if (known) return ok(known);
      const bytes = assets.get(path)!;
      const name = path.split('/').pop() ?? path;
      let ref: Result<string>;
      // Vorschau legt nichts ab; erst beim Einlesen kommen die Dateien in den Blob-Store
      if (opts.dryRun) ref = ok(encodeFileRef({ sha256: sha256Bytes(bytes), size: bytes.byteLength, mime: mimeFromName(name), name: cleanFileName(name) }));
      else ref = await this.putFile(bytes, mimeFromName(name), name);
      if (ref.ok) {
        refFor.set(path, ref.value);
        attachments++;
      }
      return ref;
    };
    for (const d of docs) {
      const p = parseDocument(layout, tm.table, d.text, { fallbackTitle: titleFromFileName(d.name) });
      if (!p.ok) {
        fileErrors.push({ file: d.name, message: p.error.message });
        continue;
      }
      p.value.ignored.forEach((k) => ignored.add(k));
      const values: Record<string, unknown> = { ...p.value.values };
      if (folder.value && (values[folder.value.key] === null || values[folder.value.key] === undefined)) {
        const dir = dirOf(d.name);
        if (dir) values[folder.value.key] = dir;
      }
      const hits = byTitle.get(normalizeTitle(String(values[layout.title.key] ?? ''))) ?? [];
      // Ordner-Abgleich (ADR-0072) legt die Zuordnung fest: ID oder null = neuer Eintrag (kein Abgleich über Titel)
      const forced = opts.ids && d.name in opts.ids ? opts.ids[d.name] : undefined;
      const id = forced !== undefined ? (forced ?? undefined) : p.value.id && alive.has(p.value.id) ? p.value.id : hits.length === 1 ? hits[0] : p.value.id;
      const existing = id ? alive.get(id) : undefined;
      // Datei- und Bildfelder: verlinkte Anhänge; ohne Datei in der Auswahl bleibt ein gleichnamiger vorhandener Anhang
      const fileFields = layout.files ?? [];
      const shas = new Set<string>();
      for (const f of fileFields) {
        const links = p.value.fileLinks?.[f.key];
        if (!links) continue;
        const current = (Array.isArray(existing?.values[f.id]) ? (existing!.values[f.id] as string[]) : []).map(decodeFileRef).filter((x): x is NonNullable<typeof x> => !!x);
        const list: string[] = [];
        for (const link of links) {
          const path = findAsset(link, d.name);
          if (path) {
            const r = await toRef(path);
            if (!r.ok) return r;
            list.push(r.value);
            shas.add(decodeFileRef(r.value)!.sha256);
            continue;
          }
          const base = (link.split('/').pop() ?? link).toLocaleLowerCase('de-DE');
          const keep = current.find((c) => c.name.toLocaleLowerCase('de-DE') === base);
          if (keep) {
            list.push(encodeFileRef(keep));
            shas.add(keep.sha256);
          } else missing.add(link);
        }
        values[f.key] = list.length ? list : null;
      }
      // Im Inhalt eingebettete Anhänge (![[bild.png]]) kommen ins erste passende Feld, das nicht im Kopf steht
      for (const link of p.value.embeds ?? []) {
        const path = findAsset(link, d.name);
        if (!path) continue;
        const r = await toRef(path);
        if (!r.ok) return r;
        const ref = decodeFileRef(r.value)!;
        if (shas.has(ref.sha256)) continue;
        const target = fileFields.find((f) => !p.value.fileLinks?.[f.key] && (f.type === 'file' || (IMAGE_MIME as readonly string[]).includes(ref.mime)));
        if (!target) continue;
        const prev = Array.isArray(values[target.key]) ? (values[target.key] as string[]) : (Array.isArray(existing?.values[target.id]) ? [...(existing!.values[target.id] as string[])] : []);
        if (prev.some((x) => decodeFileRef(x)?.sha256 === ref.sha256)) {
          values[target.key] = prev;
          continue;
        }
        values[target.key] = [...prev, r.value];
        shas.add(ref.sha256);
      }
      rows.push({ ...(id ? { id } : {}), ...values });
    }
    const names = docs.map((d) => d.name).filter((n) => !fileErrors.some((e) => e.file === n));
    const extra = { attachments, missingFiles: [...missing].slice(0, 50) };
    if (fileErrors.length) return ok({ executed: false, files: docs.length, fileErrors, ignored: [...ignored], tables: [], ...extra });
    const r = await this.importData(appId, rows, { mode: opts.mode, target: tableId, match: { [tableId]: 'id' }, ...(opts.dryRun ? { dryRun: true } : {}), ...(opts.confirmRemove ? { confirmRemove: true } : {}) });
    if (!r.ok) return r;
    // Zeilennummern → Dateinamen
    const tables = r.value.tables.map((t) => ({ ...t, errors: t.errors.map((e) => ({ ...e, file: names[e.row - 1] ?? '' })) }));
    return ok({ ...r.value, tables, files: docs.length, fileErrors, ignored: [...ignored], ...extra });
  }

  // ================= AI Handover (ADR-0062) =================

  /**
   * Markdown für ein Sprachmodell erzeugen: Einträge je Tabelle gefiltert und sortiert wie die gewählte Ansicht, begrenzt auf `limit`.
   * Nur lesend; jede Rolle, die die App lesen darf.
   */
  async handover(appId: string, spec: HandoverSpec): Promise<HandoverResult> {
    const model = await this.svc.model(appId);
    const def = model.def;
    const limit = handoverLimit(spec);
    const data: HandoverTableData[] = [];
    for (const { table, viewId } of handoverTables(def, spec)) {
      const tm = requireTable(model, table.id);
      const view = viewId ? (def.views ?? []).find((v) => v.id === viewId && v.tableId === table.id) : undefined;
      const vq = viewQuery(table, view);
      const where = vq.where ? resolveRelativeDates(vq.where, this.today()) : undefined;
      const r = await this.ws.storage.transaction(async (tx) => {
        const q = await runQuery(tx, tm, { tableId: table.id, ...(where ? { where } : {}), orderBy: vq.orderBy, scope: 'alive', limit: Math.max(limit, 1), offset: 0 });
        return { total: q.total, records: limit ? await computeFormulas(tx, model, tm, q.records, this.today()) : [] };
      }, 'read');
      data.push({ table, records: r.records, total: r.total, ...(view ? { viewName: view.name } : {}) });
    }
    const labels: Record<string, Record<string, string>> = {};
    await this.ws.storage.transaction(async (tx) => {
      for (const p of data)
        for (const f of p.table.fields.filter((x) => x.type === 'reference' && !x.archived)) {
          const rel = [...model.relations.values()].find((r) => (r.from.tableId === p.table.id && r.from.fieldId === f.id));
          const target = rel ? model.tables.get(rel.to.tableId) : undefined;
          const ids = [...new Set(p.records.flatMap((r) => { const v = r.values[f.id]; return typeof v === 'string' ? [v] : Array.isArray(v) ? (v as string[]) : []; }))];
          if (target && ids.length) labels[f.id] = { ...(labels[f.id] ?? {}), ...(await recordLabels(tx, target, ids)) };
        }
    }, 'read');
    return buildHandover({ def, spec, data, labels, now: this.ws.nowIso() });
  }

  /**
   * Handover-Vorlagen der App ersetzen und sofort veröffentlichen (nur Designer). Geändert wird ausschließlich `handovers` –
   * der Plan darf daher nur den sicheren Metadaten-Schritt enthalten. Ein offener Entwurf erhält dieselben Vorlagen.
   */
  async saveHandovers(appId: string, handovers: HandoverDef[]): Promise<Result<{ revision: number }>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    if (!Array.isArray(handovers)) return err(forgeError('handover.invalid', 'Vorlagen müssen eine Liste sein'));
    const active = (await this.svc.model(appId)).def;
    const next: AppDefinition = structuredClone(active);
    if (handovers.length) next.handovers = structuredClone(handovers);
    else delete next.handovers;
    next.app = { ...next.app, revision: active.app.revision + 1 };
    const plan = await planMigration(this.ws, appId, next);
    if (!plan.ok) return plan;
    const unsafe = plan.value.plan.steps.find((s) => s.op !== 'metadata');
    if (unsafe) return err(forgeError('handover.structure', `Nur Vorlagen dürfen sich ändern (${unsafe.description})`));
    if (!plan.value.plan.steps.length) return ok({ revision: active.app.revision });
    const txId = newTxId(this.ws);
    const r = await applyMigration(this.ws, appId, next, { actor: this.session.actor, confirmedSteps: [], expectedDefinitionHash: plan.value.plan.definitionHash, source: 'studio', txId });
    if (!r.ok) return r;
    this.svc.invalidate(appId);
    const draft = await loadDraft(this.ws, appId);
    if (draft) {
      const d = JSON.parse(draft.definition) as AppDefinition;
      if (handovers.length) d.handovers = structuredClone(handovers);
      else delete d.handovers;
      if (d.app) d.app = { ...d.app, revision: r.value.model.def.app.revision + 1 };
      await saveDraft(this.ws, appId, JSON.stringify(d), this.session.actor);
    }
    await this.svc.emitTx(txId, this.session.origin);
    return ok({ revision: r.value.model.def.app.revision });
  }

  /**
   * Rückweg des AI Handovers (ADR-0069): Antwort eines Sprachmodells lesen und jede Änderung gegen die App prüfen.
   * `check` ändert nichts; `propose` legt die gültigen als Vorschläge an (Freigabe unter „Integrationen“);
   * `apply` legt sie an und gibt sie sofort frei – jede als eigener Command mit Journal und Rückgängig.
   * `only`: nur diese Positionen (ab 1) übernehmen.
   */
  async handoverReply(appId: string, text: string, mode: 'check' | 'propose' | 'apply', opts: { only?: number[] } = {}): Promise<Result<HandoverReplyResult>> {
    if (typeof text !== 'string') return err(forgeError('handover.reply', 'Antwort als Text erwartet'));
    const parsed = parseHandoverReply(text);
    const model = await this.svc.model(appId);
    const only = Array.isArray(opts.only) ? new Set(opts.only) : null;
    const items: HandoverReplyItem[] = [];
    for (const c of parsed.changes) if (!only || only.has(c.index)) items.push(await this.checkReplyChange(appId, model, c));
    if (mode !== 'check') {
      const valid = items.filter((i) => i.ok);
      const pending = await this.listProposals({ pendingOnly: true });
      if (pending.length + valid.length > MAX_PENDING) return err(forgeError('proposal.too_many', `Es warten schon ${pending.length} Vorschläge auf Freigabe (höchstens ${MAX_PENDING})`));
      const created: AgentProposal[] = valid.map((i) => ({
        id: this.ws.uuid.next(),
        createdAt: this.ws.nowIso(),
        agent: HANDOVER_AGENT,
        appId,
        tableId: i.tableId!,
        tableName: i.tableName,
        method: i.action,
        ...(i.recordId ? { recordId: i.recordId } : {}),
        ...(i.recordLabel !== undefined ? { recordLabel: i.recordLabel } : {}),
        ...(i.values ? { values: i.values } : {}),
        ...(i.reason ? { reason: i.reason } : {}),
        status: 'pending',
      }));
      // Reihenfolge der Antwort beibehalten: die erste Änderung steht in der Liste oben
      await this.saveProposals([...created, ...(await this.listProposals())]);
      valid.forEach((i, n) => {
        i.proposalId = created[n]!.id;
        i.status = 'pending';
      });
      if (mode === 'apply') {
        for (const i of valid) {
          const r = await this.decideProposal(i.proposalId!, 'approve');
          if (!r.ok) continue;
          i.status = r.value.status;
          if (r.value.txId) i.txId = r.value.txId;
          if (r.value.message) i.message = r.value.message;
        }
      }
    }
    return ok({ items, problems: parsed.problems });
  }

  private async checkReplyChange(appId: string, model: AppModel, c: ReplyChange): Promise<HandoverReplyItem> {
    const n = c.table.toLowerCase();
    const live = model.def.tables.filter((t) => !t.archived);
    const t = live.find((x) => x.id === c.table) ?? live.find((x) => x.key.toLowerCase() === n) ?? live.find((x) => x.name.toLowerCase() === n);
    const base = { index: c.index, action: c.action, tableName: t?.name ?? c.table, ...(c.reason ? { reason: c.reason } : {}), ...(c.id ? { recordId: c.id } : {}), ...(c.values ? { given: c.values } : {}) };
    const fail = (message: string, code: string): HandoverReplyItem => ({ ...base, ok: false, message, code });
    if (!t) return fail(`Tabelle „${c.table}“ gibt es in dieser App nicht`, 'handover.reply_table');
    const tm = requireTable(model, t.id);
    let recordLabel: string | undefined;
    if (c.action !== 'create') {
      const cur = await this.getRecord(appId, t.id, c.id!);
      if (!cur) return fail(`Eintrag ${c.id} gibt es in „${t.name}“ nicht`, 'record.not_found');
      recordLabel = (await this.ws.storage.transaction((tx) => recordLabels(tx, tm, [cur.id]), 'read'))[cur.id] ?? '';
    }
    let values: Record<string, unknown> | undefined;
    if (c.action !== 'remove') {
      // Verknüpfungen dürfen den Namen des Ziels nennen (wie beim Import)
      const row = { values: { ...c.values! } };
      const refErrors = await this.resolveReferenceNames(model, t, [row]);
      if (refErrors.length) return fail(refErrors.map((e) => e.message).join('; '), 'bridge.value');
      values = row.values;
      const conv = fromBridgeValues(t, values);
      if (!conv.ok) return fail(conv.error.message, conv.error.code);
      const v = conv.value as FieldValues;
      const issues = validateValues(tm, c.action === 'create' ? withDefaults(tm, v) : v, c.action === 'create' ? 'create' : 'update');
      if (issues.length) return fail(`Bitte Werte prüfen: ${issues.map((i) => `${tm.fields.get(i.fieldId)?.field.label ?? i.fieldId}: ${i.message}`).join('; ')}`, 'record.invalid');
    }
    return { ...base, tableId: t.id, ...(recordLabel !== undefined ? { recordLabel } : {}), ...(values ? { values } : {}), ok: true };
  }

  async listSnapshots(): Promise<SnapshotInfo[]> {
    return this.svc.options.snapshots ? this.svc.options.snapshots.list() : [];
  }

  async getSnapshot(ref: string): Promise<Uint8Array | null> {
    return this.svc.options.snapshots ? this.svc.options.snapshots.get(ref) : null;
  }

  /**
   * Stellt einen Schnappschuss wieder her (nur `designer`): erst in einer temporären Datenbank prüfen,
   * dann den aktuellen Stand als Backup sichern, dann ersetzen.
   */
  async restoreSnapshot(ref: string, opts: { passphrase?: string } = {}): Promise<Result<{ preRestore: CreatedBackup }>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const bytes = await this.getSnapshot(ref);
    if (!bytes) return err(forgeError('snapshot.not_found', 'Schnappschuss nicht gefunden'));
    const temp = await this.svc.options.openTempStorage();
    try {
      await temp.restore(bytes);
      const m = await migratePlatform(temp);
      if (!m.ok) return m;
      const ic = await temp.transaction(integrityCheck, 'read');
      if (ic.integrity.join() !== 'ok' || ic.foreignKeys) return err(forgeError('snapshot.corrupt', 'Schnappschuss ist beschädigt'));
    } catch (e) {
      return err(forgeError('snapshot.corrupt', `Schnappschuss nicht lesbar: ${(e as Error).message}`));
    } finally {
      await temp.close();
    }
    return this.restoreVerified(bytes, {}, opts);
  }

  // ================= Systemzustand (Stufe E4) =================

  /** Bewerteter Systemzustand; Browser-Fakten liefert die Oberfläche. */
  async systemHealth(browser: BrowserFacts): Promise<{ items: HealthItem[]; overall: 'ok' | 'warn' | 'bad'; checkedAt: string }> {
    const apps = await this.listApps();
    const models = await Promise.all(apps.map((a) => this.svc.model(a.id)));
    const integrity = await this.checkIntegrity();
    const info = await this.storageInfo();
    const { lastBackupAt } = await this.settings();
    const snaps = await this.listSnapshots();
    const latest = snaps.map((x) => x.createdAt).sort().pop() ?? null;
    const facts = await this.ws.storage.transaction(async (tx) => {
      let missing = 0;
      for (const m of models) missing += await missingSearchIndexes(tx, m);
      return { version: await platformVersion(tx), missing, stats: await recordAndTrashStats(tx, models) };
    }, 'read');
    const files = await this.fileFacts(models);
    const items = assessHealth(
      {
        integrity,
        platformVersion: facts.version,
        platformLatest: PLATFORM_SCHEMA_VERSION,
        journalEntries: info.journalEntries,
        dbBytes: info.sizeBytes,
        lastBackupAt,
        backupProtection: (await this.backupProtection()).kind,
        snapshots: { count: snaps.length, latestAt: latest },
        drafts: apps.filter((a) => a.hasDraft).map((a) => ({ appId: a.id, name: a.name })),
        missingSearchIndexes: facts.missing,
        trash: { count: facts.stats.trash, oldestAt: facts.stats.oldestTrashAt },
        records: facts.stats.records,
        files,
        sync: await this.syncFacts(),
      },
      browser,
      this.ws.clock.nowMs(),
    );
    return { items, overall: overallHealth(items), checkedAt: this.ws.nowIso() };
  }

  /** Reparatur: Suchindex aller Apps neu aufbauen (abgeleitete Daten, kein Journal). */
  async rebuildSearch(): Promise<number> {
    let n = 0;
    for (const a of await this.listApps()) {
      const m = await this.svc.model(a.id);
      n += await this.ws.storage.transaction((tx) => rebuildSearchIndexes(tx, m), 'write');
    }
    return n;
  }

  /** Einrichtungshilfe ausgeblendet? (Arbeitsbereichs-Einstellung, Teil des Backups) */
  // ================= REST-Verbindungen und Netz-Freigaben (Stufe R1, ADR-0046) =================

  /** Freigegebene Herkünfte für Netzzugriffe von CUONG OS (Standard: localhost). */
  async networkAllow(): Promise<string[]> {
    const s = await getWorkspaceSettings(this.ws);
    return Array.isArray(s.networkAllow) ? (s.networkAllow as unknown[]).filter((x): x is string => typeof x === 'string' && normalizeOrigin(x) === x) : [...DEFAULT_NETWORK_ALLOW];
  }

  /** Freigaben ersetzen (nur Designer). Ungültige Einträge werden abgelehnt; wirksam nach dem Neuladen (Netzwerkregel). */
  async setNetworkAllow(list: string[]): Promise<Result<string[]>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const out: string[] = [];
    for (const raw of list.slice(0, 50)) {
      const n = normalizeOrigin(String(raw));
      if (!n) return err(forgeError('network.invalid', `„${String(raw).slice(0, 80)}“ ist keine gültige Adresse (z. B. https://api.example.org oder http://localhost:1880)`));
      if (!out.includes(n)) out.push(n);
    }
    await updateWorkspaceSettings(this.ws, { networkAllow: out });
    return ok(out);
  }

  async listConnections(): Promise<Connection[]> {
    const s = await getWorkspaceSettings(this.ws);
    return Array.isArray(s.connections) ? (s.connections as Connection[]) : [];
  }

  /** Verbindung anlegen oder ändern (nur Designer); Adresse muss freigegeben, Zieltabelle vorhanden sein. */
  async saveConnection(input: unknown): Promise<Result<Connection>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const c = parseConnection(input, await this.networkAllow());
    if (!c.ok) return c;
    const apps = new Set((await this.listApps()).map((a) => a.id));
    if (!apps.has(c.value.target.appId) || !(await this.svc.model(c.value.target.appId)).def.tables.some((t) => t.id === c.value.target.tableId && !t.archived)) return err(forgeError('connection.target', 'Zieltabelle nicht gefunden'));
    const list = await this.listConnections();
    const conn: Connection = { ...c.value, id: c.value.id && list.some((x) => x.id === c.value.id) ? c.value.id : newId('con', this.ws.random) };
    const next = list.some((x) => x.id === conn.id) ? list.map((x) => (x.id === conn.id ? conn : x)) : [...list, conn];
    await updateWorkspaceSettings(this.ws, { connections: next });
    return ok(conn);
  }

  async deleteConnection(id: string): Promise<Result<true>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    await updateWorkspaceSettings(this.ws, { connections: (await this.listConnections()).filter((c) => c.id !== id) });
    return ok(true);
  }

  /** Abruf über den HTTP-Port: nur freigegebene Adressen, nur JSON, Größe begrenzt. */
  private async fetchJson(c: Pick<Connection, 'method' | 'url' | 'headers' | 'body'>): Promise<Result<{ status: number; json: unknown }>> {
    const http = this.svc.options.http;
    if (!http) return err(forgeError('connection.unavailable', 'Verbindungen sind in dieser Umgebung nicht verfügbar'));
    if (!isAllowed(c.url, await this.networkAllow())) return err(forgeError('connection.not_allowed', 'Die Adresse ist nicht (mehr) freigegeben'));
    let res;
    try {
      res = await http.request({ method: c.method, url: c.url, headers: Object.fromEntries(c.headers.map((h) => [h.name, h.value])), ...(c.body ? { body: c.body } : {}) });
    } catch (e) {
      return err(forgeError('connection.network', `Keine Antwort von ${new URL(c.url).origin}: ${(e as Error).message}. Läuft der Dienst, erlaubt er Zugriffe von CUONG OS (CORS), und hat CUONG OS nach dem Freigeben neu geladen?`));
    }
    if (res.text.length > MAX_RESPONSE_BYTES) return err(forgeError('connection.too_large', 'Die Antwort ist zu groß'));
    if (res.status < 200 || res.status >= 300) return err(forgeError('connection.status', `Der Dienst antwortet mit ${res.status}: ${res.text.slice(0, 200)}`));
    try {
      return ok({ status: res.status, json: JSON.parse(res.text) as unknown });
    } catch {
      return err(forgeError('connection.json', `Die Antwort ist kein JSON (${res.contentType || 'ohne Typ'})`));
    }
  }

  /** Probeabruf für den Dialog: Listen in der Antwort, Feldpfade der ersten Elemente, Anzahl. */
  async probeConnection(input: unknown): Promise<Result<{ status: number; listPaths: string[]; fields: string[]; count: number }>> {
    const deny = this.requireDesigner();
    if (deny) return err(deny);
    const c = parseConnection(input, await this.networkAllow());
    if (!c.ok) return c;
    const r = await this.fetchJson(c.value);
    if (!r.ok) return r;
    const rows = responseRows(r.value.json, { path: c.value.path, mapping: [] });
    return ok({ status: r.value.status, listPaths: listPaths(r.value.json), fields: samplePaths(r.value.json, c.value.path), count: rows.ok ? rows.value.length : 0 });
  }

  /** Verbindung abrufen und über den Importplan übernehmen (Vorschau mit dryRun). */
  async runConnection(id: string, opts: { dryRun?: boolean; confirmRemove?: boolean } = {}): Promise<Result<Awaited<ReturnType<SessionService['importData']>> extends Result<infer T> ? T & { fetched: number } : never>> {
    const c = (await this.listConnections()).find((x) => x.id === id);
    if (!c) return err(forgeError('connection.missing', 'Verbindung nicht gefunden'));
    const r = await this.fetchJson(c);
    if (!r.ok) return r;
    const rows = responseRows(r.value.json, c);
    if (!rows.ok) return rows;
    const res = await this.importData(c.target.appId, rows.value.map((x) => x.values), { mode: c.mode, target: c.target.tableId, match: { [c.target.tableId]: c.match }, ...opts });
    return res.ok ? ok({ ...res.value, fetched: rows.value.length }) : res;
  }

  async setOnboardingDismissed(dismissed: boolean): Promise<void> {
    await updateWorkspaceSettings(this.ws, { onboardingDismissed: dismissed });
  }

  async checkIntegrity(): Promise<IntegrityReport> {
    const apps = await listApps(this.ws);
    return this.ws.storage.transaction(async (tx) => {
      const ic = await integrityCheck(tx);
      const reports: SchemaReport[] = [];
      for (const a of apps) {
        const def = loadDefinition(a.definition).definition;
        if (def) reports.push(await schemaReport(tx, buildAppModel(def)));
      }
      const ok = ic.integrity.join() === 'ok' && ic.foreignKeys === 0 && reports.every((r) => !r.missingColumns.length);
      return { ok, sqlite: ic.integrity, foreignKeyViolations: ic.foreignKeys, apps: reports };
    }, 'read');
  }
}

export type BackupProtectionSetting = { kind: 'none' } | { kind: 'passphrase' } | { kind: 'key'; recipient: string };

const DUE_PER_SOURCE = 100;
const DUE_LIMIT = 200;

/** Favorit mit Anzeige (ADR-0085). */
export interface FavoriteView extends NexusFavorite {
  key: string;
  label: string;
  appName: string;
  detail: string;
}

/** Offener Eintrag einer Aufgabenquelle. */
interface OpenDue {
  appId: string;
  appName: string;
  tableId: string;
  tableName: string;
  recordId: string;
  label: string;
  day: string | null;
  time: string | null;
  canComplete: boolean;
}

/** Ein fälliger Eintrag (ADR-0085). */
export interface DueItem {
  appId: string;
  appName: string;
  tableId: string;
  tableName: string;
  recordId: string;
  label: string;
  /** Kalendertag yyyy-mm-dd (bei Zeitpunkten lokal). */
  day: string;
  bucket: DueBucket;
  canComplete: boolean;
}

export interface DueOverview {
  today: string;
  days: number;
  sources: number;
  items: DueItem[];
  truncated: boolean;
}

/** Eintrag im Kalender über alle Apps (ADR-0089). Tage yyyy-mm-dd; Zeitpunkte nach lokalem Tag. */
export interface CalendarEvent {
  appId: string;
  appName: string;
  tableId: string;
  tableName: string;
  recordId: string;
  label: string;
  start: string;
  /** Letzter Tag (gleich `start` bei eintägigen Einträgen). */
  end: string;
  /** Uhrzeit HH:MM bei Zeitpunkten, sonst null. */
  time: string | null;
  /** Uhrzeit des Endes HH:MM, wenn die Quelle ein Ende mit Uhrzeit hat. */
  endTime: string | null;
  done: boolean;
}

export interface CalendarSourceView {
  appId: string;
  appName: string;
  tableId: string;
  tableName: string;
}

/** Eine Datei in einem Eintrag (ADR-0090). `ref` ist der kodierte Verweis aus dem Feld. */
export interface DocumentItem {
  appId: string;
  appName: string;
  tableId: string;
  tableName: string;
  recordId: string;
  label: string;
  fieldId: string;
  fieldLabel: string;
  ref: string;
  name: string;
  size: number;
  mime: string;
  kind: DocKind;
  updatedAt: string;
}

export interface DocumentOverview {
  items: DocumentItem[];
  /** Treffer nach allen Filtern (vor der Kürzung auf DOCS_LIMIT). */
  total: number;
  /** Verschiedene Dateien (nach Inhalt) und ihre Größe über alle Apps, ohne Filter. */
  files: number;
  bytes: number;
  /** Treffer je Art (Suche und App berücksichtigt, Art nicht). */
  kinds: Record<DocKind, number>;
  /** Apps mit Dateien und Treffern (Suche und Art berücksichtigt, App nicht). */
  apps: { appId: string; appName: string; count: number }[];
  truncated: boolean;
}

/** Antwort des KI-Assistenten (ADR-0091). */
export interface AssistantAnswer {
  text: string;
  model: string;
  truncated: boolean;
  parts: AnswerPart[];
  /** Belegte Quellen (Nummern) und Nummern ohne passende Quelle. */
  cited: number[];
  unknown: number[];
  sources: AssistantSource[];
  promptChars: number;
}

/** Verweise im Markdown (ADR-0094). */
const WIKI_SCAN_ROWS = 2000;
const WIKI_BROKEN_LIMIT = 500;

/** Aufgelöstes Verweisziel: Eintrag mit App und Tabelle (ADR-0094). */
export interface WikiTarget {
  appId: string;
  tableId: string;
  id: string;
  label: string;
}

/** Rückverweis; `place` nennt Tabelle bzw. „App › Tabelle“, wenn der Verweis von anderswo kommt. */
export interface WikiBacklink extends WikiTarget {
  place?: string;
}

export interface WikiBrokenLink {
  appId: string;
  appName: string;
  tableId: string;
  tableName: string;
  recordId: string;
  label: string;
  /** Verweisziel wie geschrieben. */
  target: string;
}

export interface WikiBrokenReport {
  links: WikiBrokenLink[];
  /** Geprüfte Einträge. */
  scanned: number;
  truncated: boolean;
}

/** Probelauf einer Automation (ADR-0092). */
export type AutomationPreviewEffect =
  | { kind: 'set_fields'; changes: { label: string; before: string; after: string; changed: boolean }[] }
  | { kind: 'create_record'; tableName: string; values: { label: string; value: string }[] }
  | { kind: 'webhook'; url: string; allowed: boolean }
  | { kind: 'notify'; message: string };

export interface AutomationPreviewRecord {
  recordId: string;
  label: string;
  effects: AutomationPreviewEffect[];
  /** Erste Meldung, an der der echte Lauf für diesen Eintrag scheitern würde. */
  problem?: string;
}

export interface AutomationPreview {
  automationId: string;
  name: string;
  /** all = zeitgesteuert (alle passenden), today = Datum heute erreicht, sample = letzte Einträge (angelegt/geändert). */
  mode: 'all' | 'today' | 'sample';
  /** Geprüfte Einträge (sample) bzw. alle passenden (all, today). */
  scanned: number;
  matched: number;
  records: AutomationPreviewRecord[];
  truncated: boolean;
}

export interface CalendarOverview {
  from: string;
  to: string;
  today: string;
  /** true = keine eigene Wahl, es gelten die Aufgabenquellen. */
  derived: boolean;
  sources: CalendarSourceView[];
  events: CalendarEvent[];
  truncated: boolean;
}

/** Lokale Uhrzeit HH:MM eines gespeicherten Zeitpunkts (UTC). */
/**
 * Tag und Uhrzeit, zu denen ein Eintrag einer Aufgabenquelle fällig ist. Die Uhrzeit steht im Zeitpunkt selbst oder, neben einem
 * reinen Datum, im ersten Uhrzeit-Feld (so bei „Erinnerungen“, ADR-0106). Mitternacht = ohne Uhrzeit, wie bei ganztägigen Terminen.
 */
function dueMoment(t: TableDef, dateField: FieldDef): (values: RecordData['values']) => { day: string | null; time: string | null } {
  const type = dateField.type as 'date' | 'datetime';
  const timeField = type === 'date' ? t.fields.find((f) => f.type === 'time' && !f.archived) : undefined;
  return (values) => {
    const value = values[dateField.id];
    const time = type === 'datetime' ? localTime(value) : timeField ? String(values[timeField.id] ?? '').slice(0, 5) : null;
    return { day: dayOf(value, type), time: time && time !== '00:00' ? time : null };
  };
}

function localTime(v: unknown): string | null {
  const ms = typeof v === 'string' ? Date.parse(v) : NaN;
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Offene Aufgabe aus einer Aufgabenquelle (ADR-0088). */
export interface TaskItem {
  appId: string;
  appName: string;
  tableId: string;
  tableName: string;
  recordId: string;
  label: string;
  /** Kalendertag yyyy-mm-dd oder null (ohne Datum). */
  day: string | null;
  bucket: TaskBucket;
  canComplete: boolean;
}

/** Planung (ADR-0096): ein Eintrag im Fokus des Tages. */
export interface PlanFocusItem extends PlanRef {
  appName: string;
  tableName: string;
  label: string;
  done: boolean;
  canComplete: boolean;
}

/** Vorschlag für „Was mache ich?“ (ADR-0111); `openFrom` = noch offen vom Fokus dieses Tages. */
export interface DaySuggestion extends PlanRef {
  label: string;
  openFrom: string | null;
}

/** Stand für „Mein Tag“ im Life-OS-Cockpit (ADR-0111); „missing“ = noch nicht eingerichtet. */
export type DayView =
  | { state: 'missing' }
  | {
      state: 'ready';
      today: string;
      entry: DayEntry | null;
      /** Aktive Ziele zum Verknüpfen, Jahres-Prioritäten zuerst. */
      goals: { id: string; title: string }[];
      /** Fokus des Tages aus der Planung; `own` = Aufgabe dieser App. */
      focus: (PlanFocusItem & { own: boolean })[];
      suggestions: DaySuggestion[];
      events: { recordId: string; label: string; time: string | null }[];
      recent: DayEntry[];
      /** Abgeschlossene Tage der letzten 30 Tage und davon erreichte. */
      closed: number;
      reached: number;
    };

export interface PlanDay {
  day: string;
  /** Termine aus Kalenderquellen, die keine Aufgabenquellen sind (mehrtägige an jedem Tag). */
  events: CalendarEvent[];
  /** Offene Aufgaben mit Fälligkeit an diesem Tag. */
  tasks: TaskItem[];
  focus: PlanFocusItem[];
  /** Zeitblöcke dieses Tages (ADR-0116), auch für Aufgaben mit anderer Fälligkeit. */
  blocks: PlanBlock[];
}

/** Skyline (ADR-0116): heute und die nächsten drei Tage. */
export interface SkylineOverview {
  today: string;
  days: SkylineDay[];
  /** Gewählte Kalender- und Aufgabentabellen; ohne beide zeigt die Startseite, wie man sie wählt. */
  sources: { calendars: number; tasks: number };
  /** Life-OS-App, in der „Mein Tag“ eingerichtet ist. */
  cockpit: string | null;
  truncated: boolean;
}

export interface PlanOverview {
  today: string;
  from: string;
  to: string;
  days: PlanDay[];
  /** Offene Aufgaben vor heute. */
  overdue: TaskItem[];
  /** Offene Aufgaben ohne Datum – zum Einplanen. */
  unplanned: TaskItem[];
  /** Aufgaben mit Fälligkeit im Zeitraum: erledigt / insgesamt. */
  progress: { done: number; planned: number };
  sources: TaskSourceView[];
  truncated: boolean;
}

export interface TaskSourceView {
  appId: string;
  appName: string;
  tableId: string;
  tableName: string;
  /** „+ Aufgabe“ möglich (Schnellanlage erlaubt). */
  quick: boolean;
  dateType: 'date' | 'datetime';
}

export interface TaskOverview {
  today: string;
  sources: TaskSourceView[];
  items: TaskItem[];
  truncated: boolean;
}

/** Tabelle mit Datumsfeldern als Kandidat für „Fällig“. */
/** Jahresplanung (ADR-0097): Kandidaten für Zielquellen. */
export interface GoalCandidate {
  appId: string;
  name: string;
  tables: { tableId: string; name: string; likely: boolean; dateFields: { id: string; label: string }[]; progressFields: { id: string; label: string }[]; doneFields: { id: string; label: string }[]; suggestion: GoalSource }[];
}

export interface YearGoal extends PlanRef {
  appName: string;
  tableName: string;
  label: string;
  day: string | null;
  quarter: 1 | 2 | 3 | 4 | null;
  /** Ganze Prozent 0–100; erreichte Ziele ohne Fortschrittsfeld zählen als 100. */
  progress: number | null;
  done: boolean;
}

export interface YearMonth {
  month: number;
  planned: number;
  done: number;
}

export interface YearOverview {
  year: number;
  today: string;
  months: YearMonth[];
  /** Ziele mit Zieltermin im Jahr, nach Termin. */
  goals: YearGoal[];
  /** Offene Ziele ohne Zieltermin. */
  undated: YearGoal[];
  sources: { appId: string; appName: string; tableId: string; tableName: string }[];
  taskSources: number;
  truncated: boolean;
}

/** Höchstens so viele Aufgaben je Quelle für die Monatszahlen eines Jahres. */
const YEAR_TASKS_PER_SOURCE = 5000;

export interface DueCandidate {
  appId: string;
  name: string;
  tables: { tableId: string; name: string; dateFields: { id: string; label: string }[]; doneFields: { id: string; label: string }[]; suggestion: DueSource }[];
}

/** Ziel im Befehlsmenü (ADR-0084). */
export interface CommandTarget {
  appId: string;
  name: string;
  tables: { tableId: string; name: string; quick: boolean }[];
  dashboards: { id: string; name: string }[];
}

const QUICK_PRIMARY: ReadonlySet<string> = new Set(['text', 'email', 'phone', 'url']);

/** Warum eine Tabelle keine Schnellanlage erlaubt (null = erlaubt). */
export function quickCreateProblem(t: TableDef): string | null {
  const primary = t.fields.find((f) => f.id === t.primaryFieldId);
  if (!primary || !QUICK_PRIMARY.has(primary.type)) return 'Das Primärfeld ist kein Textfeld – bitte das Formular verwenden';
  const missing = t.fields.filter((f) => f.id !== primary.id && !f.archived && f.required && (f.default === undefined || f.default === null));
  if (missing.length) return `Pflichtfelder ohne Standardwert: ${missing.map((f) => f.label).join(', ')} – bitte das Formular verwenden`;
  return null;
}

export interface NexusOverview {
  apps: { appId: string; name: string; hasDraft: boolean; tables: TableStat[]; lastChangeAt: string | null; dashboards: { id: string; name: string }[] }[];
  recent: RecentRecord[];
}

export interface ConversionPreview {
  kind: 'studio3' | 'generic';
  name: string;
  report: ConversionReport;
  /** Allgemeine Umwandlung: erkannte Tabellen-Kandidaten zur Auswahl. */
  candidates: { id: string; name: string; origin: string; suggested: boolean; records: number; fields: { label: string; type: string }[] }[];
}

/** Obergrenze für Einträge bei der Umwandlung einer HTML-App (Stufe K1b). */
const MAX_CONVERTED_RECORDS = 50_000;

/** Widget mit aufgelösten relativen Datumswerten in seinem Quellfilter (ADR-0034). */
function withResolvedDates(w: WidgetDef, today: string): WidgetDef {
  return w.source.filter ? { ...w, source: { ...w.source, filter: resolveRelativeDates(w.source.filter, today) } } : w;
}

export type WidgetOutcome = { widgetId: string; ok: true; data: WidgetData } | { widgetId: string; ok: false; error: ForgeError };

async function outcome(widgetId: string, run: () => Promise<WidgetData>): Promise<WidgetOutcome> {
  try {
    return { widgetId, ok: true, data: await run() };
  } catch (e) {
    if (e instanceof ForgeFailure) return { widgetId, ok: false, error: e.error };
    throw e;
  }
}

/**
 * Beispieldaten einer Vorlage übernehmen: Tabellen in Abhängigkeitsreihenfolge (Ziel einer Verknüpfung zuerst),
 * Verknüpfungen auf noch nicht angelegte Einträge (Zyklen) werden danach nachgetragen.
 */
async function importSample(tx: SqlTx, ctx: WriteContext, model: AppModel, data: Record<string, TemplateRecord[]>): Promise<number> {
  const tables = [...model.tables.values()].filter((tm) => data[tm.table.id]?.length);
  const deps = new Map(tables.map((tm) => [tm.table.id, new Set([...model.relations.values()].filter((r) => r.from.tableId === tm.table.id && r.to.tableId !== tm.table.id).map((r) => r.to.tableId))] as const));
  const order: TableModel[] = [];
  const done = new Set<string>();
  while (order.length < tables.length) {
    const next = tables.find((tm) => !done.has(tm.table.id) && [...deps.get(tm.table.id)!].every((d) => done.has(d) || !deps.has(d))) ?? tables.find((tm) => !done.has(tm.table.id))!;
    order.push(next);
    done.add(next.table.id);
  }
  const newIds = new Map<string, string>();
  const later: { tm: TableModel; id: string; field: string; ref: string | string[] }[] = [];
  let n = 0;
  for (const tm of order) {
    for (const row of data[tm.table.id]!) {
      const values: Record<string, unknown> = {};
      for (const [fieldId, raw] of Object.entries(row.values)) {
        const m = tm.fields.get(fieldId);
        if (!m || !m.writable || raw === null) continue;
        if (m.field.type === 'reference') {
          // n:m (ADR-0057): Liste von Vorlagen-IDs
          if (Array.isArray(raw)) {
            const targets = raw.map((x) => newIds.get(String(x)));
            if (targets.every((x) => x)) values[fieldId] = targets;
            else later.push({ tm, id: row.id, field: fieldId, ref: raw.map(String) });
            continue;
          }
          const target = newIds.get(String(raw));
          if (target) values[fieldId] = target;
          else later.push({ tm, id: row.id, field: fieldId, ref: String(raw) });
          continue;
        }
        const v = m.module.fromJson(raw, m.spec);
        if (!v.ok) return fail(forgeError('template.sample', `Beispieldaten „${tm.table.name}“ / „${m.field.label}“: ${v.error.message}`));
        values[fieldId] = v.value;
      }
      const full = withDefaults(tm, values as FieldValues);
      const issues = validateValues(tm, full, 'create').filter((i) => !(i.code === 'record.required' && later.some((l) => l.id === row.id && l.field === i.fieldId)));
      if (issues.length) return fail(forgeError('template.sample', `Beispieldaten „${tm.table.name}“: ${tm.fields.get(issues[0]!.fieldId)?.field.label ?? ''} – ${issues[0]!.message}`));
      const rec = await createRecord(tx, ctx, tm, full);
      newIds.set(row.id, rec.id);
      n++;
    }
  }
  for (const l of later) {
    const id = newIds.get(l.id);
    const target = Array.isArray(l.ref) ? l.ref.map((x) => newIds.get(x)).filter((x): x is string => !!x) : newIds.get(l.ref);
    if (!id || !target || (Array.isArray(target) && !target.length)) continue; // Verweis ins Leere: Feld bleibt leer
    const cur = await getRecord(tx, l.tm, id);
    if (cur) await updateRecord(tx, ctx, l.tm, id, { [l.field]: target } as FieldValues, cur.version);
  }
  return n;
}

// ---------- fachliche Prüfung ----------

/**
 * Löschen (Papierkorb) unter Beachtung der Beziehungsregel `onDelete` – in DERSELBEN Transaktion:
 * restrict → blockiert, set_null → Verweise leeren, cascade → abhängige Datensätze ebenfalls in den Papierkorb.
 */
async function deleteWithReferences(tx: SqlTx, ctx: WriteContext, model: AppModel, tm: TableModel, recordId: string, visited: Set<string>): Promise<void> {
  const key = `${tm.table.id}:${recordId}`;
  if (visited.has(key)) return;
  visited.add(key);
  for (const inc of await findIncoming(tx, model, tm.table.id, recordId)) {
    if (inc.onDelete === 'restrict') {
      fail(
        forgeError('record.referenced', `Wird noch von ${inc.ids.length} ${inc.ids.length === 1 ? 'Eintrag' : 'Einträgen'} in „${inc.tm.table.name}“ (Feld „${inc.field.field.label}“) verwendet`, {
          details: { tableId: inc.tm.table.id, fieldId: inc.field.field.id, count: inc.ids.length },
        }),
      );
    }
    // n:m, „Verweis leeren“: Zuordnungen auf Einträge im Papierkorb zählen nicht – sie kommen beim Wiederherstellen zurück (ADR-0057)
    if (inc.onDelete === 'set_null' && inc.field.storage.kind === 'link') continue;
    for (const id of inc.ids) {
      if (inc.onDelete === 'set_null') {
        const cur = await getRecord(tx, inc.tm, id);
        if (cur) await updateRecord(tx, ctx, inc.tm, id, { [inc.field.field.id]: null } as FieldValues, cur.version);
      } else await deleteWithReferences(tx, ctx, model, inc.tm, id, visited);
    }
  }
  await deleteRecord(tx, ctx, tm, recordId);
}

const invalid = (fieldIssues: FieldIssue[]): CommandResult => ({ ok: false, error: forgeError('record.invalid', 'Bitte Eingaben prüfen'), fieldIssues });

/** Standardwerte der Definition für nicht angegebene Felder neuer Datensätze. */
export function withDefaults(tm: TableModel, values: FieldValues): FieldValues {
  const out: Record<string, unknown> = { ...values };
  for (const m of tm.ordered) {
    if (!m.writable || m.field.default === undefined || m.field.id in out) continue;
    const r = m.module.fromJson(m.field.default, m.spec);
    if (r.ok) out[m.field.id] = r.value;
  }
  return out as FieldValues;
}

/**
 * Pflicht und Regeln. Neu: alle Pflichtfelder müssen gefüllt sein. Ändern: nur die geänderten Felder werden geprüft –
 * Altdaten mit leeren Pflichtfeldern (nach nachträglicher Pflicht) blockieren andere Änderungen nicht (docs/architecture/03 §3).
 */
export function validateValues(tm: TableModel, values: FieldValues, mode: 'create' | 'update'): FieldIssue[] {
  const issues: FieldIssue[] = [];
  for (const [fieldId, v] of Object.entries(values)) {
    const m = tm.fields.get(fieldId);
    if (!m) {
      issues.push({ fieldId, code: 'record.field_unknown', message: 'Unbekanntes Feld' });
      continue;
    }
    if (!m.writable) {
      issues.push({ fieldId, code: 'record.field_readonly', message: `„${m.field.label}“ ist nicht schreibbar` });
      continue;
    }
    if (v === null) {
      if (m.field.required) issues.push({ fieldId, code: 'record.required', message: 'Pflichtfeld' });
      continue;
    }
    for (const i of m.module.validate(v, m.spec)) issues.push({ fieldId, code: i.code, message: i.message });
  }
  if (mode === 'create') {
    for (const m of tm.ordered) {
      if (m.writable && m.field.required && !(m.field.id in values)) issues.push({ fieldId: m.field.id, code: 'record.required', message: 'Pflichtfeld' });
    }
  }
  return issues;
}

export type { Role };

/** Mehrfachbearbeitung (Stufe M1): höchstens so viele Einträge in einer Aktion. */
export const MAX_BULK = 5000;
export type BulkOp = { kind: 'set'; fieldId: string; value: unknown } | { kind: 'trash' } | { kind: 'restore' };
export interface BulkResult {
  executed: boolean;
  txId?: string;
  /** markiert (ohne doppelte) */
  total: number;
  /** werden geändert */
  change: number;
  /** haben den Wert schon */
  unchanged: number;
  /** passen nicht zur Aktion (z. B. schon im Papierkorb) oder gibt es nicht mehr */
  skipped: number;
  errors: { recordId: string; label: string; message: string }[];
  /** Namen der ersten betroffenen Einträge */
  sample: string[];
}

/** Vorschlag, wie ihn der Agent sieht (ohne interne IDs von App und Tabelle). */
/** Kennung, unter der Vorschläge aus einem AI Handover erscheinen (ADR-0069). */
export const HANDOVER_AGENT = 'ai-handover';

/** Eine Änderung aus der Antwort, geprüft gegen die App (ADR-0069). */
export interface HandoverReplyItem {
  index: number;
  action: ReplyAction;
  tableId?: string;
  tableName: string;
  recordId?: string;
  recordLabel?: string;
  /** Werte wie in der REST-API (Verknüpfungen als ID). */
  values?: Record<string, unknown>;
  /** Werte wie in der Antwort (zur Anzeige; Verknüpfungen mit Namen). */
  given?: Record<string, unknown>;
  reason?: string;
  ok: boolean;
  /** Grund, warum die Änderung nicht passt, oder Fehler beim Ausführen. */
  message?: string;
  /** Fehlercode, wenn die Änderung nicht passt (z. B. „bridge.field“). */
  code?: string;
  proposalId?: string;
  status?: AgentProposal['status'];
  txId?: string;
}

export interface RestApiSettings {
  url: string;
  token: string;
  enabled: boolean;
  grants: HtmlGrant[];
  /** KI-Agenten dürfen neue Apps als Vorschlag einreichen (MCP, ADR-0080); fehlt = aus. */
  appDrafts?: boolean;
}

export interface HandoverReplyResult {
  items: HandoverReplyItem[];
  /** Probleme der Antwort als Ganzes oder einzelner Positionen, die keine Änderung ergaben. */
  problems: { index: number | null; message: string }[];
}

function publicProposal(p: AgentProposal) {
  return { id: p.id, status: p.status, method: p.method, ...(p.method === 'app' || p.method === 'extend' ? { app: p.tableName } : { table: p.tableName }), createdAt: p.createdAt, ...(p.recordId ? { recordId: p.recordId } : {}), ...(p.values ? { values: p.values } : {}), ...(p.reason ? { reason: p.reason } : {}), ...(p.decidedAt ? { decidedAt: p.decidedAt } : {}), ...(p.message ? { message: p.message } : {}), ...(p.code ? { code: p.code } : {}), ...(p.resultId ? { resultId: p.resultId } : {}) };
}
