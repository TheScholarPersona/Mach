/// <reference lib="webworker" />
/**
 * Datenbank-Worker: SQLite-WASM (OPFS) + Anwendungsschicht (@forge/app-service). Die Oberfläche greift nur über
 * RPC zu (docs/architecture/01 §4). Hier steht KEINE Fachlogik und KEIN SQL – nur Verdrahtung.
 * Rollen: Runtime-Aufrufe laufen als `user`, Installation und Wiederherstellung als `designer`.
 */
import { gunzipSync } from 'fflate';
import { err, forgeError, ok, unwrap, type Result } from '@forge/foundation';
import { MemoryBlobStore, MemorySnapshotStore, OpfsBlobStore, OpfsSnapshotStore, SqliteWasmStorage, loadSqlite, openOpfsStorage, readOpfsText, removeOpfsDirectory, writeOpfsText, type OpfsDatabaseFiles } from '@forge/adapter-sqlite-wasm';
import { openWorkspace } from '@forge/data-engine';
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
import type { ForgeApi, InitInfo, RpcRequest, RpcResponse } from './protocol.ts';

let svc: ForgeService | null = null;
let runtime: SessionService | null = null;
let designer: SessionService | null = null;
let info: InitInfo | null = null;
const verified = new Map<string, { sqlite: Uint8Array; blobs: Record<string, Uint8Array> }>();
const MIME_BACKUP = 'application/zip';

// Mehrere Datenbanken (ADR-0061): Verzeichnis im OPFS; geöffnet ist genau eine, gewechselt wird mit Neuladen
const REGISTRY_FILE = 'cuong-databases.json';
let dbFiles: OpfsDatabaseFiles | null = null;
let activeDb = { id: '', name: '' };
// Ohne dauerhaften Speicher (z. B. per Doppelklick geöffnet, privates Fenster) liegt das Verzeichnis nur im Arbeitsspeicher –
// Umbenennen wirkt dann bis zum Schließen, statt stillschweigend zu scheitern.
let memoryRegistry: string | null = null;
const loadRegistry = async (): Promise<DatabaseRegistry> =>
  parseRegistry(dbFiles || memoryRegistry === null ? await readOpfsText(REGISTRY_FILE).catch(() => null) : memoryRegistry, new Date().toISOString());
const saveRegistry = async (r: DatabaseRegistry): Promise<void> => {
  const text = serializeRegistry(r);
  if (!dbFiles) {
    memoryRegistry = text;
    return;
  }
  await writeOpfsText(REGISTRY_FILE, text);
};
const needFiles = (): Result<OpfsDatabaseFiles> => (dbFiles ? ok(dbFiles) : err(forgeError('database.unavailable', 'Mehrere Datenbanken gibt es nur mit dauerhaftem Speicher (OPFS)')));
const randomId = () => newDatabaseId(crypto.getRandomValues(new Uint8Array(10)));

const rt = () => {
  if (!runtime) throw new Error('Worker nicht initialisiert');
  return runtime;
};
const ds = () => {
  if (!designer) throw new Error('Worker nicht initialisiert');
  return designer;
};

async function gunzip(gz: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'undefined') {
    try {
      const stream = new Blob([gz as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch {
      /* Fallback */
    }
  }
  return gunzipSync(gz);
}

/**
 * Nach einer Änderung kurz auf die ausgelösten Automationen warten (ADR-0051), damit die Liste ihre Wirkung gleich zeigt.
 * Höchstens 3 s – ein langsamer Webhook hält die Bedienung nicht auf.
 */
async function settled<T>(p: Promise<T>): Promise<T> {
  const r = await p;
  await Promise.race([rt().automationsIdle(), new Promise((done) => setTimeout(done, 3_000))]);
  return r;
}

const api: ForgeApi = {
  async init(wasmGz) {
    if (info) return info;
    const wasm = await gunzip(wasmGz);
    const registry = await loadRegistry();
    const loc = databaseLocations(registry.active);
    activeDb = { id: registry.active, name: registry.databases.find((d) => d.id === registry.active)!.name };
    const opened = await openOpfsStorage(loc.file, { wasmBinary: wasm, minCapacity: 6 + 2 * registry.databases.length });
    dbFiles = opened.files ?? null;
    const snapshots = opened.persistent ? new OpfsSnapshotStore(5, loc.snapshots) : new MemorySnapshotStore(5);
    // Dateien (Stufe F1): im OPFS neben der Datenbank; ohne OPFS nur im Arbeitsspeicher
    const blobs = opened.persistent ? new OpfsBlobStore(loc.blobs) : new MemoryBlobStore();
    const ws = unwrap(
      await openWorkspace(opened.storage, {
        beforePlatformMigration: async (bytes, from, to) => void (await snapshots.put(bytes, { reason: `Vor Plattform-Update ${from} → ${to}`, createdAt: new Date().toISOString() })),
      }),
    );
    svc = new ForgeService(ws, {
      snapshots,
      blobs,
      // REST-Verbindungen (Stufe R1): fetch im Worker; die Netzwerkregel (CSP) lässt nur freigegebene Adressen zu
      http: {
        async request(req) {
          const res = await fetch(req.url, { method: req.method, headers: req.headers, ...(req.body !== undefined ? { body: req.body } : {}), credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(req.timeoutMs ?? 15_000) });
          return { status: res.status, contentType: res.headers.get('content-type') ?? '', text: await res.text() };
        },
      },
      forgeVersion: __FORGE_VERSION__,
      openTempStorage: async () => {
        const temp = new SqliteWasmStorage(await loadSqlite());
        await temp.open({ workspaceId: 'verify' });
        return temp;
      },
    });
    runtime = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
    designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    // Zeitgesteuerte Automationen (ADR-0051): beim Start (Verpasstes einmal nachholen) und danach jede Minute – nur solange CUONG OS offen ist
    const tick = () => void runtime!.runDueAutomations().catch(() => {});
    setTimeout(tick, 2_000);
    setInterval(tick, 60_000);
    const si = await opened.storage.info();
    info = {
      sqliteVersion: si.version,
      persistent: opened.persistent,
      ...(opened.fallbackReason ? { fallbackReason: opened.fallbackReason } : {}),
      workspaceId: ws.id,
      deviceId: ws.deviceId,
      database: { ...activeDb },
    };
    return info;
  },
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
    f.value.remove(id);
    await removeOpfsDirectory(loc.blobs);
    await removeOpfsDirectory(loc.snapshots);
    await saveRegistry(r.value);
    return ok(null);
  },
  async switchDatabase(id) {
    const f = needFiles();
    if (!f.ok) return f;
    const r = activateDatabase(await loadRegistry(), id);
    if (!r.ok) return r;
    await saveRegistry(r.value);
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
      const store = new OpfsBlobStore(loc.blobs);
      for (const [sha, bytes] of Object.entries(v.blobs)) {
        const put = await store.put(bytes);
        if (put.sha256 !== sha) throw new Error(`Datei im Backup beschädigt: ${sha}`);
      }
      await f.value.write(id, copy.bytes);
      await saveRegistry(r.value);
    } catch (e) {
      try {
        f.value.remove(id);
        await removeOpfsDirectory(loc.blobs);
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
  eventflow: (appId) => rt().eventflow(appId),
  eventflowAct: (appId, input) => rt().eventflowAct(appId, input),
  eventflowRequest: (appId, input) => rt().eventflowRequest(appId, input),
  eventflowPropose: (appId, input) => rt().eventflowPropose(appId, input),
  eventflowApprove: (appId, input) => rt().eventflowApprove(appId, input),
  eventflowAcknowledge: (appId, id) => rt().eventflowAcknowledge(appId, id),
  eventflowDemo: (appId) => rt().eventflowDemo(appId),
  eventflowClock: (appId, minute) => rt().eventflowClock(appId, minute),
  eventflowSaveProposal: (appId, input) => rt().eventflowSaveProposal(appId, input),
  eventflowApproveStored: (appId, input) => rt().eventflowApproveStored(appId, input),
  eventflowDiscardProposal: (appId, id) => rt().eventflowDiscardProposal(appId, id),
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

self.onmessage = async (ev: MessageEvent<RpcRequest>) => {
  const { id, method, args } = ev.data;
  let res: RpcResponse;
  try {
    const fn = api[method] as (...a: unknown[]) => Promise<unknown>;
    res = { id, ok: true, value: await fn(...args) };
  } catch (e) {
    res = { id, ok: false, error: String((e as Error)?.message ?? e) };
  }
  const v = res.ok ? res.value : null;
  const bytes = v && typeof v === 'object' ? [(v as { bytes?: unknown }).bytes, (v as { preRestore?: { bytes?: unknown } }).preRestore?.bytes] : [];
  const transfer = bytes.filter((b): b is Uint8Array => b instanceof Uint8Array).map((b) => b.buffer as ArrayBuffer);
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(res, transfer);
};
