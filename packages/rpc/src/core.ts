/**
 * Umsetzung der ForgeApi auf @forge/app-service – eine Verdrahtung für beide Betriebsarten (ADR-0113): im Worker des Browsers
 * (SQLite-WASM, OPFS) und im Anwendungsserver (Node, SQLite-Datei). Was die Umgebung beisteuert, steht in `ForgeHost`.
 * Hier steht KEINE Fachlogik und KEIN SQL.
 * Rollen: Runtime-Aufrufe laufen als `user`, Installation und Wiederherstellung als `designer`.
 */
import { err, forgeError, ok, unwrap, type Clock, type Result } from '@forge/foundation';
import { openWorkspace, type Workspace } from '@forge/data-engine';
import type { BlobPort, HttpPort, SnapshotPort, StoragePort } from '@forge/ports';
import {
  activateDatabase,
  addDatabase,
  databaseFileName,
  databaseLocations,
  ForgeService,
  newDatabaseId,
  parseRegistry,
  removeDatabase,
  renameDatabase,
  serializeRegistry,
  type DatabaseRegistry,
  type SessionService,
} from '@forge/app-service';
import type { ForgeApi, InitInfo } from './protocol.ts';

/** Zugriff auf weitere (nicht geöffnete) Datenbanken; nur mit dauerhaftem Speicher. */
export interface HostDatabaseFiles {
  write(id: string, bytes: Uint8Array): Promise<void>;
  remove(id: string): Promise<void> | void;
  blobs(dirName: string): BlobPort;
  removeDirectory(dirName: string): Promise<void>;
}

export interface OpenedDatabase {
  storage: StoragePort;
  persistent: boolean;
  /** Grund, falls auf den Arbeitsspeicher ausgewichen werden musste. */
  fallbackReason?: string;
  snapshots: SnapshotPort;
  blobs: BlobPort;
  files: HostDatabaseFiles | null;
}

/** Was die Laufzeitumgebung beisteuert. */
export interface ForgeHost {
  forgeVersion: string;
  open(loc: { file: string; blobs: string; snapshots: string }, databaseCount: number): Promise<OpenedDatabase>;
  /** Verzeichnis der Datenbanken (ADR-0061); null = noch keines. */
  readRegistry(): Promise<string | null>;
  writeRegistry(text: string): Promise<void>;
  openTempStorage(): Promise<StoragePort>;
  http: HttpPort;
  /** Nach dem Wechsel der aktiven Datenbank: Der Server öffnet sie sofort; im Browser lädt die Seite neu. */
  afterSwitch?(): Promise<void>;
  /** Betrieb als Anwendungsserver – die Oberfläche passt Texte und Funktionen an. */
  server?: boolean;
  /** Uhr; ohne Angabe die des Rechners. */
  clock?: Clock;
}

export interface ForgeCore {
  /** Ohne `init`: Öffnen ist Sache der Umgebung (`open`). */
  api: Omit<ForgeApi, 'init'>;
  open(): Promise<InitInfo>;
  /** Schließt die geöffnete Datenbank und hält zeitgesteuerte Automationen an. */
  close(): Promise<void>;
  /** Der Dienst der geöffneten Datenbank. */
  service(): ForgeService;
}

const MIME_BACKUP = 'application/zip';

export function createForgeCore(host: ForgeHost): ForgeCore {
  let svc: ForgeService | null = null;
  let storage: StoragePort | null = null;
  let runtime: SessionService | null = null;
  let designer: SessionService | null = null;
  let info: InitInfo | null = null;
  let opening: Promise<InitInfo> | null = null;
  let timers: ReturnType<typeof setTimeout>[] = [];
  const verified = new Map<string, { sqlite: Uint8Array; blobs: Record<string, Uint8Array> }>();

  // Mehrere Datenbanken (ADR-0061): geöffnet ist genau eine
  let dbFiles: HostDatabaseFiles | null = null;
  let activeDb = { id: '', name: '' };
  // Ohne dauerhaften Speicher (z. B. per Doppelklick geöffnet, privates Fenster) liegt das Verzeichnis nur im Arbeitsspeicher –
  // Umbenennen wirkt dann bis zum Schließen, statt stillschweigend zu scheitern.
  let memoryRegistry: string | null = null;
  const loadRegistry = async (): Promise<DatabaseRegistry> => parseRegistry(dbFiles || memoryRegistry === null ? await host.readRegistry() : memoryRegistry, new Date().toISOString());
  const saveRegistry = async (r: DatabaseRegistry): Promise<void> => {
    const text = serializeRegistry(r);
    if (!dbFiles) {
      memoryRegistry = text;
      return;
    }
    await host.writeRegistry(text);
  };
  const needFiles = (): Result<HostDatabaseFiles> => (dbFiles ? ok(dbFiles) : err(forgeError('database.unavailable', 'Mehrere Datenbanken gibt es nur mit dauerhaftem Speicher (OPFS)')));
  const randomId = () => newDatabaseId(crypto.getRandomValues(new Uint8Array(10)));

  const rt = () => {
    if (!runtime) throw new Error('Datenbank ist nicht geöffnet');
    return runtime;
  };
  const ds = () => {
    if (!designer) throw new Error('Datenbank ist nicht geöffnet');
    return designer;
  };

  /**
   * Nach einer Änderung kurz auf die ausgelösten Automationen warten (ADR-0051), damit die Liste ihre Wirkung gleich zeigt.
   * Höchstens 3 s – ein langsamer Webhook hält die Bedienung nicht auf.
   */
  async function settled<T>(p: Promise<T>): Promise<T> {
    const r = await p;
    await Promise.race([rt().automationsIdle(), new Promise((done) => setTimeout(done, 3_000))]);
    return r;
  }

  /** Mehrfach aufrufbar; gleichzeitige Aufrufe öffnen nur einmal. */
  function open(): Promise<InitInfo> {
    if (info) return Promise.resolve(info);
    opening ??= openNow().finally(() => (opening = null));
    return opening;
  }

  async function openNow(): Promise<InitInfo> {
    const registry = await loadRegistry();
    const loc = databaseLocations(registry.active);
    const name = registry.databases.find((d) => d.id === registry.active)!.name;
    const opened = await host.open(loc, registry.databases.length);
    dbFiles = opened.files;
    let ws: Workspace;
    try {
      ws = unwrap(
        await openWorkspace(opened.storage, {
          ...(host.clock ? { clock: host.clock } : {}),
          beforePlatformMigration: async (bytes, from, to) => void (await opened.snapshots.put(bytes, { reason: `Vor Plattform-Update ${from} → ${to}`, createdAt: new Date().toISOString() })),
        }),
      );
    } catch (e) {
      await opened.storage.close().catch(() => {});
      throw e;
    }
    storage = opened.storage;
    activeDb = { id: registry.active, name };
    svc = new ForgeService(ws, { snapshots: opened.snapshots, blobs: opened.blobs, http: host.http, forgeVersion: host.forgeVersion, openTempStorage: () => host.openTempStorage() });
    const r = (runtime = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' }));
    designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    // Zeitgesteuerte Automationen (ADR-0051): beim Start (Verpasstes einmal nachholen) und danach jede Minute – im Browser nur,
    // solange CUONG OS offen ist, auf dem Server durchgehend
    const tick = () => void r.runDueAutomations().catch(() => {});
    timers = [setTimeout(tick, 2_000), setInterval(tick, 60_000)];
    const si = await opened.storage.info();
    info = {
      sqliteVersion: si.version,
      persistent: opened.persistent,
      ...(opened.fallbackReason ? { fallbackReason: opened.fallbackReason } : {}),
      ...(host.server ? { server: true } : {}),
      workspaceId: ws.id,
      deviceId: ws.deviceId,
      database: { ...activeDb },
    };
    return info;
  }

  async function close(): Promise<void> {
    for (const t of timers) clearTimeout(t);
    timers = [];
    const s = storage;
    await runtime?.automationsIdle();
    svc = runtime = designer = info = storage = null;
    verified.clear();
    await s?.close();
  }

  const api: Omit<ForgeApi, 'init'> = {
    async listDatabases() {
      const reg = await loadRegistry();
      return { available: !!dbFiles, active: reg.active, databases: reg.databases };
    },
    async createDatabase(name) {
      const f = needFiles();
      if (!f.ok) return f;
      const id = randomId();
      const r = addDatabase(await loadRegistry(), { id, name, now: new Date().toISOString() });
      if (!r.ok) return r;
      await saveRegistry(r.value);
      return ok({ id });
    },
    async renameDatabase(id, name) {
      const r = renameDatabase(await loadRegistry(), id, name);
      if (!r.ok) return r;
      try {
        await saveRegistry(r.value);
      } catch (e) {
        return err(forgeError('database.save_failed', `Name konnte nicht gespeichert werden: ${(e as Error).message}`));
      }
      if (id === activeDb.id) {
        activeDb = { id, name: r.value.databases.find((d) => d.id === id)!.name };
        info = { ...info!, database: { ...activeDb } };
      }
      return ok(null);
    },
    async deleteDatabase(id) {
      const f = needFiles();
      if (!f.ok) return f;
      const reg = await loadRegistry();
      // Geöffnet ist die Datenbank dieses Workers – auch wenn ein anderes Fenster inzwischen eine andere als aktiv vermerkt hat
      if (id === activeDb.id) return err(forgeError('database.active', 'Die geöffnete Datenbank lässt sich nicht löschen – zuerst eine andere öffnen'));
      const r = removeDatabase(reg, id);
      if (!r.ok) return r;
      const loc = databaseLocations(id);
      await f.value.remove(id);
      await f.value.removeDirectory(loc.blobs);
      await f.value.removeDirectory(loc.snapshots);
      await saveRegistry(r.value);
      return ok(null);
    },
    async switchDatabase(id) {
      const f = needFiles();
      if (!f.ok) return f;
      const before = await loadRegistry();
      const r = activateDatabase(before, id);
      if (!r.ok) return r;
      await saveRegistry(r.value);
      try {
        await host.afterSwitch?.();
      } catch (e) {
        // Server: Lässt sich die neue Datenbank nicht öffnen, bleibt die bisherige in Betrieb
        await saveRegistry(before);
        await host.afterSwitch?.();
        return err(forgeError('database.open_failed', `Datenbank lässt sich nicht öffnen: ${(e as Error).message}`));
      }
      return ok(null);
    },
    async openDatabaseFromBackup(token, name) {
      const f = needFiles();
      if (!f.ok) return f;
      const v = verified.get(token);
      if (!v) return err(forgeError('backup.expired', 'Backup wurde nicht geprüft oder ist abgelaufen'));
      const id = randomId();
      const r = addDatabase(await loadRegistry(), { id, name, now: new Date().toISOString() });
      if (!r.ok) return r;
      const loc = databaseLocations(id);
      // Eigene Geräte-ID, Synchronisation aus (ADR-0083) – sonst schrieben zwei Datenbanken unter derselben Kennung in denselben Raum
      const copy = await rt().prepareDatabaseCopy(v.sqlite);
      try {
        // Erst Dateien und Datenbank ablegen, dann ins Verzeichnis eintragen – ein Abbruch hinterlässt keinen halben Eintrag
        const store = f.value.blobs(loc.blobs);
        for (const [sha, bytes] of Object.entries(v.blobs)) {
          const put = await store.put(bytes);
          if (put.sha256 !== sha) throw new Error(`Datei im Backup beschädigt: ${sha}`);
        }
        await f.value.write(id, copy.bytes);
        await saveRegistry(r.value);
      } catch (e) {
        try {
          await f.value.remove(id);
          await f.value.removeDirectory(loc.blobs);
        } catch {
          /* Aufräumen nach Fehler – bestmöglich */
        }
        return err(forgeError('database.open_failed', `Datenbank konnte nicht angelegt werden: ${(e as Error).message}`));
      }
      verified.clear();
      return ok({ id });
    },
    listApps: () => rt().listApps(),
    installApp: (definition) => ds().installApp(definition, 'template'),
    getDefinition: (appId) => rt().getDefinition(appId),
    query: (appId, spec) => rt().query(appId, spec),
    getRecord: (appId, tableId, recordId) => rt().getRecord(appId, tableId, recordId),
    create: (appId, tableId, values, clientOpId) => settled(rt().execute({ type: 'record.create', appId, tableId, values, clientOpId })),
    update: (appId, tableId, recordId, patch, expectedVersion, clientOpId) => settled(rt().execute({ type: 'record.update', appId, tableId, recordId, patch, expectedVersion, clientOpId })),
    remove: (appId, tableId, recordId, clientOpId) => rt().execute({ type: 'record.delete', appId, tableId, recordId, clientOpId }),
    purge: (appId, tableId, recordId, clientOpId) => rt().execute({ type: 'record.purge', appId, tableId, recordId, clientOpId, confirm: 'purge' }),
    restore: (appId, tableId, recordId, clientOpId) => rt().execute({ type: 'record.restore', appId, tableId, recordId, clientOpId }),
    undo: (txId) => rt().undo(txId),
    referenceInfo: p => rt().referenceInfo(p),
    appReferences: p => rt().appReferences(p),
    editAppReference: (source, target, remove) => rt().editAppReference(source, target, remove),
    lookupLabels: (appId, tableId, ids, fieldId) => rt().lookupLabels(appId, tableId, ids, fieldId),
    recordOptions: (appId, tableId, search, details) => rt().recordOptions(appId, tableId, search, details),
    related: (appId, relationId, recordId) => rt().related(appId, relationId, recordId),
    mindGraph: (q) => rt().mindGraph(q),
    listHtmlApps: () => rt().listHtmlApps(),
    importHtmlApp: (input) => ds().importHtmlApp(input),
    updateHtmlApp: (id, input) => ds().updateHtmlApp(id, input),
    addHtmlResources: (id, files) => ds().addHtmlResources(id, files),
    setHtmlGrants: (id, grants) => ds().setHtmlGrants(id, grants),
    networkAllow: () => ds().networkAllow(),
    setNetworkAllow: (list) => ds().setNetworkAllow(list),
    listConnections: () => ds().listConnections(),
    saveConnection: (c) => ds().saveConnection(c),
    deleteConnection: (id) => ds().deleteConnection(id),
    probeConnection: (c) => ds().probeConnection(c),
    runConnection: (id, opts) => ds().runConnection(id, opts),
    restApiSettings: () => ds().restApiSettings(),
    syncSettings: () => rt().syncSettings(),
    setSyncSettings: (s) => ds().setSyncSettings(s),
    syncNow: () => rt().syncNow(),
    syncConflicts: () => rt().syncConflicts(),
    resolveSyncConflict: (id) => rt().resolveSyncConflict(id),
    adoptSyncConflict: (id) => rt().adoptSyncConflict(id),
    appleSettings: () => rt().appleSettings(),
    setAppleSettings: (s) => ds().setAppleSettings(s),
    appleLists: () => ds().appleLists(),
    connectApple: (input) => ds().connectApple(input),
    disconnectApple: (linkId) => ds().disconnectApple(linkId),
    appleSync: (opts) => rt().appleSync(opts),
    localAiSettings: () => rt().localAiSettings(),
    setLocalAiSettings: (s) => ds().setLocalAiSettings(s),
    localAiModels: (url) => rt().localAiModels(url),
    localAiChat: (prompt) => rt().localAiChat(prompt),
    deleteApp: (appId, opts) => ds().deleteApp(appId, opts),
    setRestApiSettings: (s) => ds().setRestApiSettings(s),
    apiBridge: (call) => ds().apiBridge(call),
    proposeAiApp: (input) => ds().proposeAiApp(input),
    aiExtensionBase: (appRef) => ds().aiExtensionBase(appRef),
    proposeAiAppExtension: (input) => ds().proposeAiAppExtension(input),
    htmlBridge: (id, call) => ds().htmlBridge(id, call),
    embedHtmlApp: (id, embed) => ds().embedHtmlApp(id, embed),
    embeddedHtmlApps: (appId) => ds().embeddedHtmlApps(appId),
    restoreHtmlVersion: (id, version) => ds().restoreHtmlVersion(id, version),
    htmlVersions: (id) => rt().htmlVersions(id),
    openHtmlApp: (id, version) => rt().openHtmlApp(id, version),
    async htmlFile(id, version) {
      const f = await rt().htmlFile(id, version);
      return f ? { bytes: f.bytes, fileName: f.fileName, mime: 'text/html' } : null;
    },
    saveHtmlState: (id, diff) => rt().saveHtmlState(id, diff),
    renameHtmlApp: (id, name) => ds().renameHtmlApp(id, name),
    deleteHtmlApp: (id) => ds().deleteHtmlApp(id),
    htmlConversionPreview: (id, structure) => ds().htmlConversionPreview(id, structure),
    convertHtmlApp: (id, opts) => ds().convertHtmlApp(id, opts),
    unarchiveHtmlApp: (id) => ds().unarchiveHtmlApp(id),
    timeline: (q) => rt().timeline(q),
    recordHistory: (appId, tableId, recordId) => rt().recordHistory(appId, tableId, recordId),
    wikiResolve: (appId, tableId, titles) => rt().wikiResolve(appId, tableId, titles),
    wikiLinkPlace: (appId, tableId, target) => rt().wikiLinkPlace(appId, tableId, target),
    wikiBrokenLinks: () => rt().wikiBrokenLinks(),
    wikiBacklinks: (appId, tableId, recordId) => rt().wikiBacklinks(appId, tableId, recordId),
    wikiReferrerCount: (appId, tableId, title) => rt().wikiReferrerCount(appId, tableId, title),
    wikiRelink: (appId, tableId, oldTitle, newTitle) => rt().wikiRelink(appId, tableId, oldTitle, newTitle),
    search: (appId, text, limit) => rt().search(appId, text, limit),
    nexus: (limit) => rt().nexus(limit),
    commandTargets: () => rt().commandTargets(),
    quickCreate: (appId, tableId, title) => settled(rt().quickCreate(appId, tableId, title)),
    updateCell: (appId, tableId, recordId, fieldId, value, expectedVersion) => settled(rt().updateCell(appId, tableId, recordId, fieldId, value, expectedVersion)),
    nexusSettings: () => rt().nexusSettings(),
    updateNexusSettings: (patch) => rt().updateNexusSettings(patch),
    toggleFavorite: (f) => rt().toggleFavorite(f),
    favorites: () => rt().favorites(),
    dueCandidates: () => rt().dueCandidates(),
    dueItems: (days) => rt().dueItems(days),
    completeDue: (appId, tableId, recordId) => settled(rt().completeDue(appId, tableId, recordId)),
    tasks: () => rt().tasks(),
    addTask: (appId, tableId, title, day) => settled(rt().addTask(appId, tableId, title, day)),
    calendarSources: () => rt().calendarSources(),
    calendarEvents: (from, to) => rt().calendarEvents(from, to),
    planning: (from, days) => rt().planning(from, days),
    setPlanFocus: (day, refs) => rt().setPlanFocus(day, refs),
    rescheduleTask: (appId, tableId, recordId, day) => settled(rt().rescheduleTask(appId, tableId, recordId, day)),
    skyline: () => rt().skyline(),
    setPlanBlock: (day, ref, block) => rt().setPlanBlock(day, ref, block),
    goalSources: () => rt().goalSources(),
    goalCandidates: () => rt().goalCandidates(),
    setGoalSources: (list) => rt().setGoalSources(list),
    planYear: (year) => rt().planYear(year),
    documents: (q) => rt().documents(q),
    assistantSources: (question, appIds) => rt().assistantSources(question, appIds),
    askAssistant: (question, picks) => rt().askAssistant(question, picks),
    putFile: (bytes, mime, name) => rt().putFile(bytes, mime, name),
    getFile: (sha) => rt().getFile(sha),
    fileHistory: (appId, tableId, recordId, fieldId) => rt().fileHistory(appId, tableId, recordId, fieldId),
    collectGarbage: (days) => ds().collectGarbage(days),
    exportTemplate: (appId, meta) => ds().exportTemplate(appId, meta),
    saveTemplate: (t) => ds().saveTemplate(t),
    listTemplates: () => rt().listTemplates(),
    getTemplate: (id) => rt().getTemplate(id),
    deleteTemplate: (id) => ds().deleteTemplate(id),
    installTemplate: (t, opts) => ds().installTemplate(t, opts),
    searchAll: (text, limit) => rt().searchAll(text, limit),
    dashboardData: (appId, dashboardId, opts) => rt().dashboardData(appId, dashboardId, opts),
    widgetPreview: (appId, widget, opts) => rt().widgetPreview(appId, widget, opts),
    storageInfo: () => rt().storageInfo(),
    systemHealth: (browser) => rt().systemHealth(browser),
    rebuildSearch: () => rt().rebuildSearch(),
    setOnboardingDismissed: (d) => rt().setOnboardingDismissed(d),
    settings: () => rt().settings(),
    async createBackup(opts) {
      const r = await rt().createProtectedBackup(opts ?? {});
      if (!r.ok) return r;
      return { ok: true, value: { bytes: r.value.bytes, fileName: databaseFileName(activeDb.name, r.value.fileName), mime: r.value.encrypted === 'none' ? MIME_BACKUP : 'application/octet-stream', encrypted: r.value.encrypted } };
    },
    backupProtection: () => rt().backupProtection(),
    async exportSqlite() {
      const r = await rt().exportSqlite();
      if (!r.ok) return r;
      return { ok: true, value: { bytes: r.value.bytes, fileName: databaseFileName(activeDb.name, r.value.fileName), mime: 'application/vnd.sqlite3', blobCount: r.value.blobCount, missingBlobs: r.value.missingBlobs } };
    },
    setBackupProtection: (input) => ds().setBackupProtection(input),
    newBackupKey: () => ds().newBackupKey(),
    async verifyBackup(bytes, secret) {
      const { sqlite, blobs, needsSecret, ...report } = await rt().verifyBackup(bytes, secret);
      if (!report.ok || !sqlite) return { token: null, report, ...(needsSecret ? { needsSecret } : {}) };
      const token = svc!.workspace.uuid.next();
      verified.clear();
      verified.set(token, { sqlite, blobs: blobs ?? {} });
      return { token, report };
    },
    async restoreBackup(token, opts) {
      const v = verified.get(token);
      if (!v) throw new Error('Backup wurde nicht geprüft oder ist abgelaufen');
      const res = await ds().restoreVerified(v.sqlite, v.blobs, opts ?? {});
      if (!res.ok) return res;
      const r = res.value;
      verified.clear();
      const ws = svc!.workspace;
      info = { ...info!, workspaceId: ws.id, deviceId: ws.deviceId };
      const pre = r.preRestore;
      return { ok: true, value: { preRestore: { bytes: pre.bytes, fileName: pre.fileName.replace('.forgebackup', '-vor-wiederherstellung.forgebackup'), mime: MIME_BACKUP }, info: info! } };
    },
    async exportData(appId, opts) {
      const { text, fileName } = await rt().exportData(appId, opts);
      return { bytes: new TextEncoder().encode(text), fileName, mime: 'application/json' };
    },
    importData: (appId, input, opts) => rt().importData(appId, input, opts),
    bulkEdit: (appId, tableId, recordIds, op, opts) => settled(rt().bulkEdit(appId, tableId, recordIds, op, opts)),
    automationRuns: (appId) => rt().automationRuns(appId),
    automationNotices: (appId) => rt().automationNotices(appId),
    markNoticesRead: (ids) => rt().markNoticesRead(ids),
    automationApprovals: (appId) => rt().automationApprovals(appId),
    approveAutomation: (id) => ds().approveAutomation(id),
    rejectAutomation: (id) => ds().rejectAutomation(id),
    lifeOs: (appId) => rt().lifeOs(appId),
    lifeOsSetupDay: (appId) => ds().lifeOsSetupDay(appId),
    lifeOsSaveDay: (appId, input, clientOpId) => rt().lifeOsSaveDay(appId, input, clientOpId),
    lifeOsSetupAffirmations: (appId) => ds().lifeOsSetupAffirmations(appId),
    lifeOsDrawCard: (appId, clientOpId) => rt().lifeOsDrawCard(appId, clientOpId),
    listProposals: (opts) => rt().listProposals(opts),
    decideProposal: (id, decision, note) => ds().decideProposal(id, decision, note), // Designer: auch neue Apps (ADR-0080)
    runAutomationNow: (appId, automationId) => ds().runAutomationNow(appId, automationId),
    previewAutomation: (appId, automation) => ds().previewAutomation(appId, automation),
    getDocument: (appId, tableId, recordId, prefill) => rt().getDocument(appId, tableId, recordId, prefill),
    saveDocument: (appId, tableId, input) => settled(rt().saveDocument(appId, tableId, input)),
    async exportDocuments(appId, tableId, opts) {
      const r = await rt().exportDocuments(appId, tableId, opts ?? {});
      return { ...r, mime: 'application/zip' };
    },
    sharePointPlan: (appId) => rt().sharePointPlan(appId),
    async exportSharePoint(appId) {
      const r = await rt().exportSharePoint(appId);
      return { ...r, mime: 'application/zip' };
    },
    importDocuments: (appId, tableId, files, opts) => settled(rt().importDocuments(appId, tableId, files, opts)),
    folderSync: (appId, tableId, input) => settled(rt().folderSync(appId, tableId, input)),
    importBibliography: (appId, input) => settled(rt().importBibliography(appId, input)),
    exportBibliography: (appId, input) => rt().exportBibliography(appId, input),
    citeResolve: (keys) => rt().citeResolve(keys),
    citeUsages: (appId, recordId) => rt().citeUsages(appId, recordId),
    literatureInfo: (appId) => rt().literatureInfo(appId),
    icmInfo: (appId) => rt().icmInfo(appId),
    icmContracts: (appId, workflowId) => rt().icmContracts(appId, workflowId),
    handover: (appId, spec) => rt().handover(appId, spec),
    saveHandovers: (appId, handovers) => ds().saveHandovers(appId, handovers),
    handoverReply: (appId, text, mode, opts) => settled(rt().handoverReply(appId, text, mode, opts)),
    async exportMarkdown(appId, opts) {
      const { text, fileName } = await rt().exportMarkdown(appId, opts);
      return { bytes: new TextEncoder().encode(text), fileName, mime: 'text/markdown' };
    },
    importCsv: (appId, tableId, bytes, opts) => rt().importCsv(appId, tableId, bytes, opts),
    async exportCsv(appId, tableId, opts) {
      const { text, fileName } = await rt().exportCsv(appId, tableId, opts);
      return { bytes: new TextEncoder().encode(text), fileName, mime: 'text/csv' };
    },
    async getDraft(appId) {
      const apps = await ds().listApps();
      const isDraft = apps.find((a) => a.id === appId)?.hasDraft ?? false;
      return { definition: await ds().getDefinition(appId, 'draft'), isDraft };
    },
    saveDraft: (appId, draft) => ds().saveDraft(appId, draft),
    discardDraft: (appId) => ds().discardDraft(appId),
    relationUsage: (appId,id) => ds().relationUsage(appId,id),
    planPublish: (appId) => ds().planPublish(appId),
    publish: (appId, expectedDefinitionHash, confirmedSteps) => ds().publish(appId, { expectedDefinitionHash, confirmedSteps }),
    createNewApp: (definition) => ds().installApp(definition, 'studio'),
    createAiApp: (definition) => ds().installApp(definition, 'ai'),
    listSnapshots: () => ds().listSnapshots(),
    async downloadSnapshot(ref) {
      const bytes = await ds().getSnapshot(ref);
      return bytes ? { bytes, fileName: `${ref}.sqlite3`, mime: 'application/vnd.sqlite3' } : null;
    },
    async restoreSnapshot(ref, opts) {
      const r = await ds().restoreSnapshot(ref, opts ?? {});
      if (!r.ok) return { error: r.error.message, code: r.error.code };
      const ws = svc!.workspace;
      info = { ...info!, workspaceId: ws.id, deviceId: ws.deviceId };
      return { preRestore: { bytes: r.value.preRestore.bytes, fileName: r.value.preRestore.fileName.replace('.forgebackup', '-vor-wiederherstellung.forgebackup'), mime: MIME_BACKUP } };
    },
    checkIntegrity: () => ds().checkIntegrity(),
  };

  return {
    api,
    open,
    close,
    service: () => {
      if (!svc) throw new Error('Datenbank ist nicht geöffnet');
      return svc;
    },
  };
}
