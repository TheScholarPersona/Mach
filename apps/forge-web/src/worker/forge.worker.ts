/// <reference lib="webworker" />
/**
 * Datenbank-Worker: SQLite-WASM (OPFS) + Data Engine. Die Oberfläche greift nur über RPC zu (docs/architecture/01 §4).
 * Enthält eine VORLÄUFIGE Anwendungsschicht (Pflichtfelder, Regeln) bis @forge/app-service (Schritt 2.6).
 */
import { gunzipSync } from 'fflate';
import { forgeError, unwrap } from '@forge/foundation';
import { SqliteWasmStorage, loadSqlite, openOpfsStorage } from '@forge/adapter-sqlite-wasm';
import { createBackup, toCsv, verifyBackup } from '@forge/vault';
import {
  createApp,
  createRecord,
  deleteRecord,
  getRecord,
  getWorkspaceSettings,
  inWriteTransaction,
  updateWorkspaceSettings,
  loadActiveApp,
  openWorkspace,
  requireTable,
  restoreRecord,
  runQuery,
  updateRecord,
  type AppModel,
  type FieldValues,
  type TableModel,
  type Workspace,
} from '@forge/data-engine';
import type { StoragePort } from '@forge/ports';
import type { FieldIssue, ForgeApi, InitInfo, RpcRequest, RpcResponse, WriteResult } from './protocol.ts';

const ACTOR = 'user:local';
let ws: Workspace | null = null;
let storage: StoragePort | null = null;
const verified = new Map<string, Uint8Array>();
const MIME_BACKUP = 'application/zip';
let info: InitInfo | null = null;
const models = new Map<string, AppModel>();

const requireWs = () => {
  if (!ws) throw new Error('Worker nicht initialisiert');
  return ws;
};

async function model(appId: string): Promise<AppModel> {
  const cached = models.get(appId);
  if (cached) return cached;
  const m = unwrap(await loadActiveApp(requireWs(), appId));
  models.set(appId, m);
  return m;
}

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

/** Pflichtfelder und Regeln (vorläufig hier, künftig app-service). Prüft den Endzustand des Datensatzes. */
function validateValues(tm: TableModel, values: Record<string, unknown>, touched: Iterable<string>): FieldIssue[] {
  const issues: FieldIssue[] = [];
  const touchedSet = new Set(touched);
  for (const m of tm.ordered) {
    if (!m.writable) continue;
    const v = values[m.field.id] ?? null;
    if (m.field.required && v === null) issues.push({ fieldId: m.field.id, message: 'Pflichtfeld' });
    if (v !== null && touchedSet.has(m.field.id)) for (const i of m.module.validate(v as never, m.spec)) issues.push({ fieldId: m.field.id, message: i.message });
  }
  return issues;
}

const invalid = (fieldIssues: FieldIssue[]): WriteResult => ({ ok: false, error: forgeError('record.invalid', 'Bitte Eingaben prüfen'), fieldIssues });

/** Standardwerte der Definition für neue Datensätze. */
function withDefaults(tm: TableModel, values: FieldValues): FieldValues {
  const out: Record<string, unknown> = { ...values };
  for (const m of tm.ordered) {
    if (!m.writable || m.field.default === undefined || m.field.id in out) continue;
    const r = m.module.fromJson(m.field.default, m.spec);
    if (r.ok) out[m.field.id] = r.value;
  }
  return out as FieldValues;
}

const api: ForgeApi = {
  async init(wasmGz) {
    if (info) return info;
    const wasm = await gunzip(wasmGz);
    const opened = await openOpfsStorage('forge-workspace', { wasmBinary: wasm });
    storage = opened.storage;
    ws = unwrap(await openWorkspace(opened.storage));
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
  async listApps() {
    const rows = await requireWs().storage.transaction(
      (tx) => tx.all<{ id: string; key: string; definition: string }>('SELECT a.id, a.key, r.definition FROM _forge_app a JOIN _forge_app_revision r ON r.app_id = a.id AND r.revision = a.active_revision WHERE a.archived_at IS NULL ORDER BY a.created_at'),
      'read',
    );
    return rows.map((r) => ({ id: r.id, key: r.key, name: (JSON.parse(r.definition) as { app: { name: string } }).app.name }));
  },
  async installApp(definition) {
    const r = await createApp(requireWs(), definition, { actor: ACTOR, source: 'template' });
    if (!r.ok) return r;
    models.set(r.value.model.def.app.id, r.value.model);
    return { ok: true, value: r.value.model.def.app.id };
  },
  async getDefinition(appId) {
    return (await model(appId)).def;
  },
  async query(appId, spec) {
    const tm = requireTable(await model(appId), spec.tableId);
    return requireWs().storage.transaction((tx) => runQuery(tx, tm, spec), 'read');
  },
  async create(appId, tableId, values) {
    const tm = requireTable(await model(appId), tableId);
    const full = withDefaults(tm, values);
    const issues = validateValues(tm, full, Object.keys(full));
    if (issues.length) return invalid(issues);
    return inWriteTransaction(requireWs(), ACTOR, (tx, ctx) => createRecord(tx, ctx, tm, full), tm);
  },
  async update(appId, tableId, id, patch, expectedVersion) {
    const w = requireWs();
    const tm = requireTable(await model(appId), tableId);
    const current = await w.storage.transaction((tx) => getRecord(tx, tm, id), 'read');
    if (!current) return { ok: false, error: forgeError('record.not_found', 'Datensatz existiert nicht mehr') };
    const issues = validateValues(tm, { ...current.values, ...patch }, Object.keys(patch));
    if (issues.length) return invalid(issues);
    return inWriteTransaction(w, ACTOR, (tx, ctx) => updateRecord(tx, ctx, tm, id, patch, expectedVersion), tm);
  },
  async remove(appId, tableId, id) {
    const tm = requireTable(await model(appId), tableId);
    return inWriteTransaction(requireWs(), ACTOR, (tx, ctx) => deleteRecord(tx, ctx, tm, id), tm);
  },
  async restore(appId, tableId, id) {
    const tm = requireTable(await model(appId), tableId);
    return inWriteTransaction(requireWs(), ACTOR, (tx, ctx) => restoreRecord(tx, ctx, tm, id), tm);
  },
  async storageInfo() {
    const w = requireWs();
    const si = await w.storage.info();
    const [j] = await w.storage.transaction((tx) => tx.all<{ n: number }>('SELECT count(*) AS n FROM _forge_journal'), 'read');
    return { sizeBytes: si.sizeBytes, persistent: si.persistent, vfs: si.vfs, journalEntries: Number(j?.n ?? 0) };
  },
  async settings() {
    const s = await getWorkspaceSettings(requireWs());
    return { lastBackupAt: typeof s.lastBackupAt === 'string' ? s.lastBackupAt : null };
  },
  async createBackup() {
    const w = requireWs();
    const b = await createBackup(w, { forgeVersion: __FORGE_VERSION__ });
    await updateWorkspaceSettings(w, { lastBackupAt: b.manifest.createdAt });
    return { bytes: b.bytes, fileName: b.fileName, mime: MIME_BACKUP };
  },
  async verifyBackup(bytes) {
    const report = await verifyBackup(bytes, {
      openTempStorage: async () => {
        const temp = new SqliteWasmStorage(await loadSqlite());
        await temp.open({ workspaceId: 'verify' });
        return temp;
      },
    });
    const { sqlite, ...rest } = report;
    if (!report.ok || !sqlite) return { token: null, report: rest };
    const token = requireWs().uuid.next();
    verified.clear();
    verified.set(token, sqlite);
    return { token, report: rest };
  },
  async restoreBackup(token) {
    const sqlite = verified.get(token);
    if (!sqlite || !storage) throw new Error('Backup wurde nicht geprüft oder ist abgelaufen');
    const w = requireWs();
    const pre = await createBackup(w, { forgeVersion: __FORGE_VERSION__ });
    await storage.restore(sqlite);
    verified.clear();
    models.clear();
    ws = unwrap(await openWorkspace(storage, { keepDeviceId: w.deviceId }));
    info = { ...info!, workspaceId: ws.id, deviceId: ws.deviceId };
    return { preRestore: { bytes: pre.bytes, fileName: pre.fileName.replace('.forgebackup', '-vor-wiederherstellung.forgebackup'), mime: MIME_BACKUP }, info };
  },
  async exportCsv(appId, tableId) {
    const tm = requireTable(await model(appId), tableId);
    const { records } = await requireWs().storage.transaction((tx) => runQuery(tx, tm, { tableId, limit: 10_000, orderBy: [{ fieldId: tm.table.primaryFieldId, dir: 'asc' }] }), 'read');
    const text = toCsv(tm, records, { locale: 'de-DE' });
    return { bytes: new TextEncoder().encode(text), fileName: `${tm.table.key}-${new Date().toISOString().slice(0, 10)}.csv`, mime: 'text/csv' };
  },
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
