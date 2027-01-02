/**
 * RPC-Vertrag zwischen Oberfläche und Kern. Im Browser überträgt der Worker per structured clone, beim Anwendungsserver HTTP
 * mit codec.ts (BigInt und Binärdaten eingeschlossen). Die Umsetzung (core.ts) reicht an @forge/app-service durch.
 */
import type { Result } from '@forge/foundation';
import type { AppDefinition, AppTemplate, AutomationDef, HandoverDef, ValidationReport, WidgetDef } from '@forge/definition';
import type { ReferencePoint, DashboardSelections, FieldVersion, SearchHit, StoredTemplate, MigrationPlan, QueryResult, QuerySpec, RecordData, WidgetOptions } from '@forge/data-engine';
import type { AppleDirection, AppleKind, AppleLists, AppleReport, AppleSettingsView, SyncConflictView, SyncReport, SyncSettingsView, LocalAiAnswer, LocalAiSettings, AgentProposal, DatabaseEntry, HandoverReplyResult, HandoverResult, HandoverSpec, AppSummary, FolderSyncInput, FolderSyncResult, BibImportInput, BibImportResult, BibExportInput, BibExportResult, CiteHit, CiteUsage, IcmContracts, AutomationNotice, AutomationApproval, AutomationRun, WikiTarget, WikiBacklink, WikiBrokenReport, LifeOsOverview, BackupProtectionSetting, BulkOp, BulkResult, BundleFile, Connection, HtmlGrant, HtmlEmbed, AffirmationsView, DayInput, DayView, ImportOptions, MarkdownLayout, ConversionPreview, ConversionReport, HtmlAnalysis, HtmlAppSummary, HtmlVersionInfo, MindGraph, MindQuery, RecordHistory, TimelineItem, TimelineQuery, BrowserFacts, CommandResult, FieldValues, HealthItem, IntegrityReport, NexusOverview, CommandTarget, WidgetOutcome, NexusSettings, NexusFavorite, FavoriteView, DueOverview, DueCandidate, TaskOverview, CalendarOverview, CalendarSource, DocumentOverview, DocumentQuery, AssistantAnswer, AssistantSource, AutomationPreview, SpSchema, PlanOverview, PlanFocusItem, PlanRef, PlanBlock, SkylineOverview, GoalSource, GoalCandidate, YearOverview } from '@forge/app-service';
import type { SnapshotInfo } from '@forge/ports';
import type { BackupSecret, BackupVerification } from '@forge/vault';

export interface InitInfo {
  sqliteVersion: string;
  persistent: boolean;
  fallbackReason?: string;
  /** Betrieb über den Anwendungsserver (ADR-0113): Daten liegen zentral, nicht in diesem Browser. */
  server?: boolean;
  workspaceId: string;
  deviceId: string;
  /** Geöffnete Datenbank (ADR-0061). */
  database: { id: string; name: string };
}

export interface DatabaseList {
  /** false: ohne dauerhaften Speicher gibt es nur die eine Datenbank im Arbeitsspeicher. */
  available: boolean;
  active: string;
  databases: DatabaseEntry[];
}

export type WriteResult = CommandResult;

export interface RestApiSettings {
  url: string;
  token: string;
  enabled: boolean;
  grants: HtmlGrant[];
  /** KI-Agenten dürfen neue Apps als Vorschlag einreichen (MCP, ADR-0080). */
  appDrafts?: boolean;
}

/** Ergebnis von Vorschau bzw. Ausführung eines Imports (JSON und CSV). */
export interface ImportSummary {
  executed: boolean;
  txId?: string;
  tables: { tableId: string; name: string; create: number; update: number; remove: number; removeSample: string[]; skipped: number; unchanged: number; errors: { row: number; message: string }[] }[];
}

export interface DocumentImportSummary {
  executed: boolean;
  txId?: string;
  files: number;
  fileErrors: { file: string; message: string }[];
  ignored: string[];
  tables: (Omit<ImportSummary['tables'][number], 'errors'> & { errors: { row: number; message: string; file?: string }[] })[];
  /** Übernommene Anhänge und verlinkte, aber fehlende Anhänge (ADR-0067). */
  attachments?: number;
  missingFiles?: string[];
}

export interface FileOut {
  bytes: Uint8Array;
  fileName: string;
  mime: string;
}

export interface ForgeApi {
  init(wasmGz: Uint8Array): Promise<InitInfo>;
  // Mehrere Datenbanken (ADR-0061); nach switchDatabase lädt die Oberfläche neu
  listDatabases(): Promise<DatabaseList>;
  createDatabase(name: string): Promise<Result<{ id: string }>>;
  renameDatabase(id: string, name: string): Promise<Result<null>>;
  deleteDatabase(id: string): Promise<Result<null>>;
  switchDatabase(id: string): Promise<Result<null>>;
  openDatabaseFromBackup(token: string, name: string): Promise<Result<{ id: string }>>;
  listApps(): Promise<AppSummary[]>;
  installApp(definition: unknown): Promise<Result<string>>;
  getDefinition(appId: string): Promise<AppDefinition>;
  query(appId: string, spec: QuerySpec): Promise<QueryResult>;
  getRecord(appId: string, tableId: string, recordId: string): Promise<RecordData | null>;
  create(appId: string, tableId: string, values: FieldValues, clientOpId: string): Promise<WriteResult>;
  update(appId: string, tableId: string, id: string, patch: FieldValues, expectedVersion: number, clientOpId: string): Promise<WriteResult>;
  remove(appId: string, tableId: string, id: string, clientOpId: string): Promise<WriteResult>;
  purge(appId: string, tableId: string, id: string, clientOpId: string): Promise<WriteResult>;
  restore(appId: string, tableId: string, id: string, clientOpId: string): Promise<WriteResult>;
  undo(txId: string): Promise<Result<{ txId: string }>>;
  storageInfo(): Promise<{ sizeBytes: number; persistent: boolean; vfs?: string; journalEntries: number }>;
  settings(): Promise<{ lastBackupAt: string | null; onboardingDismissed: boolean }>;
  /** Stufe E4: Systemzustand (Browser-Fakten kommen von der Oberfläche), Reparatur Suchindex, Einrichtungshilfe. */
  systemHealth(browser: BrowserFacts): Promise<{ items: HealthItem[]; overall: 'ok' | 'warn' | 'bad'; checkedAt: string }>;
  rebuildSearch(): Promise<number>;
  setOnboardingDismissed(dismissed: boolean): Promise<void>;
  /** Backup gemäß Schutz-Einstellung (Stufe F3); bei Passwortschutz mit Passwort. */
  createBackup(opts?: { passphrase?: string }): Promise<Result<FileOut & { encrypted: 'none' | 'passphrase' | 'key' }>>;
  backupProtection(): Promise<BackupProtectionSetting>;
  /** Die geöffnete Datenbank als SQLite-Datei mit allen Dateien (ADR-0064/0065); abgelehnt bei eingeschaltetem Backup-Schutz. */
  exportSqlite(): Promise<Result<FileOut & { blobCount: number; missingBlobs: number }>>;
  setBackupProtection(input: { kind: 'none' } | { kind: 'passphrase'; passphrase: string; repeat: string } | { kind: 'key'; identity: string }): Promise<Result<BackupProtectionSetting>>;
  newBackupKey(): Promise<{ identity: string; recipient: string }>;
  /** Prüft ein Backup; bei Erfolg wird es im Worker vorgehalten und über `token` wiederhergestellt. */
  verifyBackup(bytes: Uint8Array, secret?: BackupSecret): Promise<{ token: string | null; report: Omit<BackupVerification, 'sqlite' | 'blobs'>; needsSecret?: 'passphrase' | 'key' }>;
  restoreBackup(token: string, opts?: { passphrase?: string }): Promise<Result<{ preRestore: FileOut; info: InitInfo }>>;
  exportCsv(appId: string, tableId: string, opts?: { query?: QuerySpec; recordIds?: string[]; idColumn?: boolean }): Promise<FileOut>;
  /** CSV-Import (Stufe E7): gleicher Plan wie JSON; Spalten ohne Feld werden ignoriert. */
  importCsv(appId: string, tableId: string, bytes: Uint8Array, opts: Omit<ImportOptions, 'target'> & { dryRun?: boolean; confirmRemove?: boolean; zoneOffsetMinutes?: number }): Promise<Result<ImportSummary & { ignoredColumns: string[] }>>;
  /** JSON-Export und -Import (Stufe E5) und Markdown-Export (Stufe E6). */
  exportData(appId: string, opts?: { tableId?: string; query?: QuerySpec; recordIds?: string[] }): Promise<FileOut>;
  importData(appId: string, input: unknown, opts: ImportOptions & { dryRun?: boolean; confirmRemove?: boolean }): Promise<Result<ImportSummary>>;
  /** Mehrfachbearbeitung (Stufe M1, ADR-0050): Feld setzen, Papierkorb, Wiederherstellen – mit Vorschau, eine Transaktion. */
  bulkEdit(appId: string, tableId: string, recordIds: string[], op: BulkOp, opts?: { dryRun?: boolean }): Promise<Result<BulkResult>>;
  /** Automationen (ADR-0051): Protokoll der Läufe; zeitgesteuerte von Hand starten (Designer). */
  automationRuns(appId?: string): Promise<AutomationRun[]>;
  /** Hinweise aus Automationen (ADR-0071), neueste zuerst. */
  automationNotices(appId?: string): Promise<AutomationNotice[]>;
  /** Hinweise als gelesen markieren (ohne IDs: alle); liefert die Zahl der ungelesenen. */
  markNoticesRead(ids?: string[]): Promise<number>;
  /** Freigaben (ADR-0093): wartende Läufe, freigeben (führt aus) oder verwerfen. */
  automationApprovals(appId?: string): Promise<AutomationApproval[]>;
  approveAutomation(approvalId: string): Promise<Result<AutomationRun>>;
  rejectAutomation(approvalId: string): Promise<Result<AutomationRun>>;
  /** Life OS (ADR-0059): Cockpit aus den Einträgen der Vorlage. */
  lifeOs(appId: string): Promise<Result<LifeOsOverview & { affirmations: AffirmationsView; day: DayView }>>;
  /** „Mein Tag“ (ADR-0111): Tabellen ergänzen; heutigen Tag anlegen oder ändern. */
  lifeOsSetupDay(appId: string): Promise<Result<true>>;
  lifeOsSaveDay(appId: string, input: DayInput, clientOpId?: string): Promise<Result<{ txId: string }>>;
  /** Affirmationen (ADR-0103): Tabellen ergänzen; Tageskarte ziehen. */
  lifeOsSetupAffirmations(appId: string): Promise<Result<true>>;
  lifeOsDrawCard(appId: string, clientOpId?: string): Promise<Result<{ text: string; txId: string | null }>>;
  /** Agenten-API (ADR-0060): Vorschläge von Agenten anzeigen und entscheiden. */
  listProposals(opts?: { pendingOnly?: boolean }): Promise<AgentProposal[]>;
  decideProposal(id: string, decision: 'approve' | 'reject', note?: string): Promise<Result<AgentProposal>>;
  runAutomationNow(appId: string, automationId: string): Promise<Result<AutomationRun>>;
  /** Probelauf (ADR-0092): zeigt, was die Automation jetzt bewirken würde, ändert nichts. */
  previewAutomation(appId: string, automation: AutomationDef): Promise<Result<AutomationPreview>>;
  exportMarkdown(appId: string, opts: { tableId?: string; query?: QuerySpec; recordIds?: string[]; columns?: string[]; layout: MarkdownLayout; frontmatter?: boolean; title?: string }): Promise<FileOut>;
  /** Wiki als Markdown (ADR-0063): Seite als ein Dokument; Ordner mit .md-Dateien (.zip) hinaus und herein. */
  getDocument(appId: string, tableId: string, recordId?: string, prefill?: FieldValues): Promise<Result<{ text: string; version: number | null }>>;
  saveDocument(appId: string, tableId: string, input: { recordId?: string; expectedVersion?: number; text: string; extra?: FieldValues; clientOpId?: string }): Promise<WriteResult & { ignored?: string[] }>;
  exportDocuments(appId: string, tableId: string, opts?: { folderField?: string }): Promise<FileOut & { count: number; attachments: number; missingFiles: number }>;
  /** SharePoint-Paket (ADR-0095): Vorschau der Listen und Unterschiede; ZIP mit CSV, Schema, Anlagen und PnP-Skript. */
  sharePointPlan(appId: string): Promise<SpSchema>;
  exportSharePoint(appId: string): Promise<FileOut & { lists: number; records: number; files: number; missingFiles: number; losses: number }>;
  importDocuments(appId: string, tableId: string, files: { name: string; bytes: Uint8Array }[], opts: { mode: ImportOptions['mode']; dryRun?: boolean; confirmRemove?: boolean; folderField?: string }): Promise<Result<DocumentImportSummary>>;
  /** Ordner verbinden (ADR-0072): Abgleich planen oder ausführen; Dateien schreibt die Oberfläche. */
  folderSync(appId: string, tableId: string, input: FolderSyncInput): Promise<Result<FolderSyncResult>>;
  /** Literatur (ADR-0073): BibTeX/RIS einlesen, Verzeichnis/Export, Zitate auflösen, Verwendungen. */
  importBibliography(appId: string, input: BibImportInput): Promise<Result<BibImportResult>>;
  exportBibliography(appId: string, input: BibExportInput): Promise<Result<BibExportResult>>;
  citeResolve(keys: string[]): Promise<Record<string, CiteHit>>;
  citeUsages(appId: string, recordId: string): Promise<CiteUsage[]>;
  literatureInfo(appId: string): Promise<{ sourcesTableId: string; projects: { id: string; label: string }[] } | null>;
  icmInfo(appId: string): Promise<{ workflowsTableId: string } | null>;
  icmContracts(appId: string, workflowId: string): Promise<Result<IcmContracts>>;
  /** AI Handover (ADR-0062): Markdown für ein Sprachmodell; Vorlagen stehen in der App-Definition. */
  handover(appId: string, spec: HandoverSpec): Promise<HandoverResult>;
  saveHandovers(appId: string, handovers: HandoverDef[]): Promise<Result<{ revision: number }>>;
  /** Rückweg (ADR-0069): Antwort prüfen, als Vorschläge anlegen oder sofort übernehmen. */
  handoverReply(appId: string, text: string, mode: 'check' | 'propose' | 'apply', opts?: { only?: number[] }): Promise<Result<HandoverReplyResult>>;
  referenceInfo(p: ReferencePoint): Promise<{ label: string; parts: { id: string; label: string }[] } | null>;
  appReferences(p: ReferencePoint): Promise<{ source: ReferencePoint; target: ReferencePoint; incoming: boolean }[]>;
  editAppReference(source: ReferencePoint, target: ReferencePoint, remove: boolean): Promise<Result<boolean>>;
  lookupLabels(appId: string, tableId: string, ids: string[], fieldId?: string): Promise<Record<string, string>>;
  recordOptions(appId: string, tableId: string, search?: string, details?: boolean): Promise<{ id: string; label: string }[]>;
  related(appId: string, relationId: string, recordId: string): Promise<{ tableId: string; records: { id: string; label: string }[] }>;
  /** HTML-Apps (Stufe K1, ADR-0035). */
  listHtmlApps(): Promise<HtmlAppSummary[]>;
  importHtmlApp(input: { bytes: Uint8Array; fileName?: string; name?: string; files?: BundleFile[] }): Promise<Result<{ id: string; name: string; analysis: HtmlAnalysis; inlined: string[] }>>;
  /** Fehlende Begleitdateien einbetten (Stufe K2a). */
  addHtmlResources(id: string, files: BundleFile[]): Promise<Result<{ version: number | null; inlined: string[]; missing: string[] }>>;
  /** Datenbrücke (Stufe K2b): Freigaben setzen und Aufrufe aus der HTML-App ausführen. */
  setHtmlGrants(id: string, grants: HtmlGrant[]): Promise<Result<HtmlGrant[]>>;
  htmlBridge(id: string, call: unknown): Promise<Result<unknown>>;
  /** HTML-App als Reiter in eine App einbetten oder aufheben (ADR-0102). */
  embedHtmlApp(id: string, embed: { appId: string; label?: string | null; mode?: 'read' | 'write' } | null): Promise<Result<HtmlEmbed | null>>;
  embeddedHtmlApps(appId: string): Promise<HtmlAppSummary[]>;
  /** Netz-Freigaben und REST-Verbindungen (Stufe R1). */
  networkAllow(): Promise<string[]>;
  setNetworkAllow(list: string[]): Promise<Result<string[]>>;
  listConnections(): Promise<Connection[]>;
  saveConnection(c: unknown): Promise<Result<Connection>>;
  deleteConnection(id: string): Promise<Result<true>>;
  probeConnection(c: unknown): Promise<Result<{ status: number; listPaths: string[]; fields: string[]; count: number }>>;
  runConnection(id: string, opts?: { dryRun?: boolean; confirmRemove?: boolean }): Promise<Result<ImportSummary & { fetched: number }>>;
  /** Synchronisation zwischen Geräten über einen eigenen Sync-Server (ADR-0082). */
  syncSettings(): Promise<SyncSettingsView>;
  setSyncSettings(s: { url: string; space: string; token?: string; enabled: boolean; runsAutomations?: boolean }): Promise<Result<SyncSettingsView>>;
  syncNow(): Promise<Result<SyncReport>>;
  syncConflicts(): Promise<SyncConflictView[]>;
  resolveSyncConflict(id: string): Promise<Result<true>>;
  /** „Diesen Wert übernehmen“: unterlegenen Wert als neue Änderung zurückschreiben (ADR-0083). */
  adoptSyncConflict(id: string): Promise<Result<{ txId: string }>>;
  /** Apple Kalender und Erinnerungen über das Hilfsprogramm auf dem Mac (ADR-0106). */
  appleSettings(): Promise<AppleSettingsView>;
  setAppleSettings(s: { url: string; token?: string; enabled: boolean }): Promise<Result<AppleSettingsView>>;
  appleLists(): Promise<Result<AppleLists>>;
  connectApple(input: { kind: AppleKind; listId: string; tableId?: string; appId?: string; direction?: AppleDirection }): Promise<Result<AppleSettingsView>>;
  disconnectApple(linkId: string): Promise<Result<AppleSettingsView>>;
  appleSync(opts?: { dryRun?: boolean; confirmDeletes?: boolean }): Promise<Result<AppleReport>>;
  /** Lokale KI über eine OpenAI-kompatible Schnittstelle (ADR-0076). */
  localAiSettings(): Promise<LocalAiSettings>;
  setLocalAiSettings(s: { url: string; model: string; enabled: boolean }): Promise<Result<LocalAiSettings>>;
  localAiModels(url?: string): Promise<Result<string[]>>;
  localAiChat(prompt: string): Promise<Result<LocalAiAnswer>>;
  /** Eigene REST-API über das lokale Relay (Stufe R2). */
  restApiSettings(): Promise<RestApiSettings>;
  /** App endgültig löschen (Stufe A2): Bestätigung durch den Namen, vorher Schnappschuss. */
  deleteApp(appId: string, opts: { confirmName: string }): Promise<Result<{ appId: string; key: string; name: string; tables: number; records: number; snapshot: string | null }>>;
  setRestApiSettings(s: RestApiSettings): Promise<Result<RestApiSettings>>;
  apiBridge(call: unknown): Promise<Result<unknown>>;
  /** Neue App aus einem geprüften KI-Entwurf als Vorschlag (MCP, ADR-0080). */
  /** Ergänzung einer bestehenden App (MCP, ADR-0081): Grundlage lesen und als Vorschlag einreichen. */
  aiExtensionBase(appRef: string): Promise<Result<{ appId: string; definition: AppDefinition }>>;
  proposeAiAppExtension(input: { appId: string; definition: AppDefinition; agent?: string; reason?: string; summary?: { art: string; name: string; detail?: string; hinweis?: string }[] }): Promise<Result<{ proposal: AgentProposal }>>;
  proposeAiApp(input: { definition: AppDefinition; agent?: string; reason?: string; summary?: { art: string; name: string; detail?: string; hinweis?: string }[] }): Promise<Result<{ proposal: AgentProposal }>>;
  updateHtmlApp(id: string, input: { bytes: Uint8Array; fileName?: string }): Promise<Result<{ version: number; analysis: HtmlAnalysis }>>;
  restoreHtmlVersion(id: string, version: number): Promise<Result<{ version: number }>>;
  htmlVersions(id: string): Promise<HtmlVersionInfo[]>;
  openHtmlApp(id: string, version?: number): Promise<{ id: string; name: string; version: number; html: string; state: Record<string, string> } | null>;
  htmlFile(id: string, version?: number): Promise<FileOut | null>;
  saveHtmlState(id: string, diff: unknown): Promise<Result<{ bytes: number }>>;
  renameHtmlApp(id: string, name: string): Promise<Result<true>>;
  deleteHtmlApp(id: string): Promise<Result<true>>;
  /** Umwandlung in eine CUONG-OS-App (Stufe K1b). */
  htmlConversionPreview(id: string, structure?: unknown): Promise<Result<ConversionPreview>>;
  convertHtmlApp(id: string, opts: { name?: string; withData?: boolean; archive?: boolean; structure?: unknown; include?: string[] }): Promise<Result<{ appId: string; records: number; report: ConversionReport; dataError?: string; archived: boolean }>>;
  unarchiveHtmlApp(id: string): Promise<Result<true>>;
  /** Wissensgraph (Stufe G3). */
  mindGraph(q: MindQuery): Promise<MindGraph>;
  /** Zeitstrahl und Verlauf (Stufe G2). */
  timeline(q: TimelineQuery): Promise<{ items: TimelineItem[]; next: number | null }>;
  recordHistory(appId: string, tableId: string, recordId: string): Promise<RecordHistory>;
  /** Wiki (Stufe G1): Titel auflösen, Rückverweise, Verweise beim Umbenennen mitändern. */
  /** Ziele mit App und Tabelle (ADR-0094: auch [[Tabelle/Titel]] und [[App/Tabelle/Titel]]). */
  wikiResolve(appId: string, tableId: string, titles: string[]): Promise<Record<string, WikiTarget>>;
  wikiBacklinks(appId: string, tableId: string, recordId: string): Promise<WikiBacklink[]>;
  wikiLinkPlace(appId: string, tableId: string, target: string): Promise<{ appId: string; tableId: string; title: string; place?: string }>;
  /** Ungültige Verweise in Markdown-Feldern aller Apps (ADR-0094). */
  wikiBrokenLinks(): Promise<WikiBrokenReport>;
  wikiReferrerCount(appId: string, tableId: string, title: string): Promise<number>;
  wikiRelink(appId: string, tableId: string, oldTitle: string, newTitle: string): Promise<{ updated: number; conflicts: number; txIds: string[] }>;
  /** Stufe F1: Dateien ablegen (liefert kodierten Verweis), lesen (Hash geprüft), aufräumen (Designer). */
  putFile(bytes: Uint8Array, mime: string, name: string): Promise<Result<string>>;
  getFile(sha256: string): Promise<Uint8Array | null>;
  /** Stufe F2: Versionen eines Datei-/Bildfelds (aus dem Journal). */
  fileHistory(appId: string, tableId: string, recordId: string, fieldId: string): Promise<FieldVersion[]>;
  collectGarbage(graceDays?: number): Promise<Result<{ files: number; bytes: number }>>;
  /** Stufe E3: Vorlagen (exportieren, speichern, auflisten, laden, löschen, installieren). */
  exportTemplate(appId: string, meta: { name: string; description?: string; withData?: boolean }): Promise<Result<AppTemplate>>;
  saveTemplate(template: unknown): Promise<Result<{ id: string }>>;
  listTemplates(): Promise<StoredTemplate[]>;
  getTemplate(id: string): Promise<Result<AppTemplate>>;
  deleteTemplate(id: string): Promise<Result<true>>;
  installTemplate(template: unknown, opts?: { name?: string; withData?: boolean }): Promise<Result<{ appId: string; records: number; dataError?: string }>>;
  /** Stufe E2: Startseite (Apps mit Kennzahlen, zuletzt bearbeitet) und Suche über alle Apps. */
  nexus(recentLimit?: number): Promise<NexusOverview>;
  /** Befehlsmenü (ADR-0084): Apps, Tabellen, Dashboards; Schnellanlage nur mit Titel. */
  commandTargets(): Promise<CommandTarget[]>;
  quickCreate(appId: string, tableId: string, title: string): Promise<Result<{ recordId: string; txId: string }>>;
  /** Direktbearbeitung in der Tabelle (ADR-0086): ein Feld als record.update mit erwarteter Version. */
  updateCell(appId: string, tableId: string, recordId: string, fieldId: string, value: unknown, expectedVersion: number): Promise<CommandResult>;
  /** Nexus persönlich (ADR-0085): Favoriten, Fälliges, Kartenanordnung – pro Gerät, nicht synchronisiert. */
  nexusSettings(): Promise<NexusSettings>;
  updateNexusSettings(patch: Partial<NexusSettings>): Promise<Result<NexusSettings>>;
  toggleFavorite(f: NexusFavorite): Promise<Result<{ favorite: boolean }>>;
  favorites(): Promise<FavoriteView[]>;
  dueCandidates(): Promise<DueCandidate[]>;
  dueItems(days?: number): Promise<DueOverview>;
  completeDue(appId: string, tableId: string, recordId: string): Promise<Result<{ txId: string }>>;
  /** Aufgaben zentral (ADR-0088): alle offenen Einträge der Aufgabenquellen. */
  tasks(): Promise<TaskOverview>;
  addTask(appId: string, tableId: string, title: string, day: string | null): Promise<Result<{ recordId: string; txId: string }>>;
  /** Kalender über alle Apps (ADR-0089): Kalenderquellen (ohne eigene Auswahl die Aufgabenquellen) und Einträge im Zeitraum. */
  calendarSources(): Promise<{ sources: CalendarSource[]; derived: boolean }>;
  calendarEvents(from: string, to: string): Promise<Result<CalendarOverview>>;
  /** Planung (ADR-0096): Tag oder Woche, Fokus je Tag, Aufgaben verschieben. */
  planning(from: string, days: 1 | 7): Promise<Result<PlanOverview>>;
  setPlanFocus(day: string, refs: PlanRef[]): Promise<Result<PlanFocusItem[]>>;
  rescheduleTask(appId: string, tableId: string, recordId: string, day: string | null): Promise<Result<{ txId: string }>>;
  /** Skyline (ADR-0116): heute und drei Tage als Stadt; Zeitblock eines Eintrags setzen oder entfernen (`null`). */
  skyline(): Promise<SkylineOverview>;
  setPlanBlock(day: string, ref: PlanRef, block: { at: string; minutes: number } | null): Promise<Result<PlanBlock | null>>;
  /** Jahresplanung (ADR-0097): Zielquellen und Jahresübersicht. */
  goalSources(): Promise<GoalSource[]>;
  goalCandidates(): Promise<GoalCandidate[]>;
  setGoalSources(list: GoalSource[]): Promise<Result<GoalSource[]>>;
  planYear(year: number): Promise<Result<YearOverview>>;
  /** Dokumente zentral (ADR-0090): alle Dateien aus Datei- und Bildfeldern aller Apps, mit Suche und Filtern. */
  documents(q?: DocumentQuery): Promise<Result<DocumentOverview>>;
  /** KI-Assistent mit Quellen (ADR-0091): erst passende Einträge suchen, dann nur die gewählten an die lokale KI senden. */
  assistantSources(question: string, appIds?: string[]): Promise<Result<{ terms: string[]; sources: AssistantSource[] }>>;
  askAssistant(question: string, picks: { appId: string; tableId: string; recordId: string }[]): Promise<Result<AssistantAnswer>>;
  searchAll(text: string, limitPerTable?: number): Promise<(SearchHit & { appId: string })[]>;
  /** Stufe E1: app-weite Volltextsuche (Treffer mit Auszug). */
  search(appId: string, text: string, limitPerTable?: number): Promise<SearchHit[]>;
  /** Stufe D: Werte aller Widgets eines Dashboards (Fehler je Widget isoliert). */
  dashboardData(appId: string, dashboardId: string, opts?: WidgetOptions & { selections?: DashboardSelections }): Promise<Result<{ dashboardId: string; today: string; widgets: WidgetOutcome[] }>>;
  /** Stufe D: Vorschau eines Widgets aus dem Entwurf gegen die aktiven Daten. */
  widgetPreview(appId: string, widget: WidgetDef, opts?: WidgetOptions): Promise<WidgetOutcome>;

  // ---------- Studio (Rolle designer) ----------
  /** Entwurf, falls vorhanden, sonst aktive Definition. */
  getDraft(appId: string): Promise<{ definition: AppDefinition; isDraft: boolean }>;
  saveDraft(appId: string, draft: AppDefinition): Promise<Result<ValidationReport>>;
  discardDraft(appId: string): Promise<Result<true>>;
  relationUsage(appId:string, relationId:string):Promise<{count:number;fingerprint:string;targets:string[]}>;
  planPublish(appId: string): Promise<Result<MigrationPlan>>;
  publish(appId: string, expectedDefinitionHash: string, confirmedSteps: string[]): Promise<Result<{ revision: number; migrationId: string }>>;
  createNewApp(definition: AppDefinition): Promise<Result<string>>;
  /** KI-Entwurf (ADR-0078): neue App mit Herkunft „ai“. */
  createAiApp(definition: AppDefinition): Promise<Result<string>>;
  listSnapshots(): Promise<SnapshotInfo[]>;
  downloadSnapshot(ref: string): Promise<FileOut | null>;
  restoreSnapshot(ref: string, opts?: { passphrase?: string }): Promise<{ preRestore: FileOut } | { error: string; code?: string }>;
  checkIntegrity(): Promise<IntegrityReport>;
}

export type RpcRequest = { id: number; method: keyof ForgeApi; args: unknown[] };
export type RpcResponse = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string };
