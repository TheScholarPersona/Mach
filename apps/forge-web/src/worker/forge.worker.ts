/// <reference lib="webworker" />
/**
 * Datenbank-Worker: SQLite-WASM (OPFS) + Anwendungsschicht (@forge/app-service). Die Oberfläche greift nur über
 * RPC zu (docs/architecture/01 §4). Hier steht KEINE Fachlogik und KEIN SQL – nur Verdrahtung.
 * Rollen: Runtime-Aufrufe laufen als `user`, Installation und Wiederherstellung als `designer`.
 */
import { gunzipSync } from 'fflate';
import { unwrap } from '@forge/foundation';
import { MemoryBlobStore, MemorySnapshotStore, OpfsBlobStore, OpfsSnapshotStore, SqliteWasmStorage, loadSqlite, openOpfsStorage } from '@forge/adapter-sqlite-wasm';
import { openWorkspace } from '@forge/data-engine';
import { ForgeService, type SessionService } from '@forge/app-service';
import type { ForgeApi, InitInfo, RpcRequest, RpcResponse } from './protocol.ts';

let svc: ForgeService | null = null;
let runtime: SessionService | null = null;
let designer: SessionService | null = null;
let info: InitInfo | null = null;
const verified = new Map<string, { sqlite: Uint8Array; blobs: Record<string, Uint8Array> }>();
const MIME_BACKUP = 'application/zip';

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
    const opened = await openOpfsStorage('forge-workspace', { wasmBinary: wasm });
    const snapshots = opened.persistent ? new OpfsSnapshotStore(5) : new MemorySnapshotStore(5);
    // Dateien (Stufe F1): im OPFS neben der Datenbank; ohne OPFS nur im Arbeitsspeicher
    const blobs = opened.persistent ? new OpfsBlobStore() : new MemoryBlobStore();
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
          const res = await fetch(req.url, { method: req.method, headers: req.headers, ...(req.body !== undefined ? { body: req.body } : {}), credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(15_000) });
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
    };
    return info;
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
  deleteApp: (appId, opts) => ds().deleteApp(appId, opts),
  setRestApiSettings: (s) => ds().setRestApiSettings(s),
  apiBridge: (call) => ds().apiBridge(call),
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
  wikiBacklinks: (appId, tableId, recordId) => rt().wikiBacklinks(appId, tableId, recordId),
  wikiReferrerCount: (appId, tableId, title) => rt().wikiReferrerCount(appId, tableId, title),
  wikiRelink: (appId, tableId, oldTitle, newTitle) => rt().wikiRelink(appId, tableId, oldTitle, newTitle),
  search: (appId, text, limit) => rt().search(appId, text, limit),
  nexus: (limit) => rt().nexus(limit),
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
    return { ok: true, value: { bytes: r.value.bytes, fileName: r.value.fileName, mime: r.value.encrypted === 'none' ? MIME_BACKUP : 'application/octet-stream', encrypted: r.value.encrypted } };
  },
  backupProtection: () => rt().backupProtection(),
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
  lifeOs: (appId) => rt().lifeOs(appId),
  listProposals: (opts) => rt().listProposals(opts),
  decideProposal: (id, decision, note) => rt().decideProposal(id, decision, note),
  runAutomationNow: (appId, automationId) => ds().runAutomationNow(appId, automationId),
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
