/// <reference lib="webworker" />
/**
 * Datenbank-Worker: SQLite-WASM (OPFS) als Umgebung für den gemeinsamen Kern (@forge/rpc, ADR-0113). Die Oberfläche greift nur
 * über RPC zu (docs/architecture/01 §4). Hier steht KEINE Fachlogik und KEIN SQL – nur Verdrahtung.
 */
import { gunzipSync } from 'fflate';
import { MemoryBlobStore, MemorySnapshotStore, OpfsBlobStore, OpfsSnapshotStore, SqliteWasmStorage, loadSqlite, openOpfsStorage, readOpfsText, removeOpfsDirectory, writeOpfsText } from '@forge/adapter-sqlite-wasm';
import { createForgeCore, type ForgeApi, type RpcRequest, type RpcResponse } from '@forge/rpc';

// Verzeichnis der Datenbanken (ADR-0061) im OPFS; gewechselt wird mit Neuladen
const REGISTRY_FILE = 'cuong-databases.json';
let wasm: Uint8Array | null = null;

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

const core = createForgeCore({
  forgeVersion: __FORGE_VERSION__,
  readRegistry: () => readOpfsText(REGISTRY_FILE).catch(() => null),
  writeRegistry: (text) => writeOpfsText(REGISTRY_FILE, text),
  async open(loc, databaseCount) {
    const opened = await openOpfsStorage(loc.file, { ...(wasm ? { wasmBinary: wasm } : {}), minCapacity: 6 + 2 * databaseCount });
    const pool = opened.files;
    return {
      storage: opened.storage,
      persistent: opened.persistent,
      ...(opened.fallbackReason ? { fallbackReason: opened.fallbackReason } : {}),
      snapshots: opened.persistent ? new OpfsSnapshotStore(5, loc.snapshots) : new MemorySnapshotStore(5),
      // Dateien (Stufe F1): im OPFS neben der Datenbank; ohne OPFS nur im Arbeitsspeicher
      blobs: opened.persistent ? new OpfsBlobStore(loc.blobs) : new MemoryBlobStore(),
      files: pool ? { write: (id, bytes) => pool.write(id, bytes), remove: (id) => pool.remove(id), blobs: (dir) => new OpfsBlobStore(dir), removeDirectory: removeOpfsDirectory } : null,
    };
  },
  // REST-Verbindungen (Stufe R1): fetch im Worker; die Netzwerkregel (CSP) lässt nur freigegebene Adressen zu
  http: {
    async request(req) {
      const res = await fetch(req.url, { method: req.method, headers: req.headers, ...(req.body !== undefined ? { body: req.body } : {}), credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(req.timeoutMs ?? 15_000) });
      return { status: res.status, contentType: res.headers.get('content-type') ?? '', text: await res.text() };
    },
  },
  openTempStorage: async () => {
    const temp = new SqliteWasmStorage(await loadSqlite());
    await temp.open({ workspaceId: 'verify' });
    return temp;
  },
});

const api: ForgeApi = {
  ...core.api,
  async init(wasmGz) {
    wasm ??= await gunzip(wasmGz);
    return core.open();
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
