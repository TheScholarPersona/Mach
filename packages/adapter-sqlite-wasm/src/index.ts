/**
 * StoragePort-Adapter für das offizielle SQLite-WASM (ADR-0011).
 * Dieselbe Engine läuft in Node (Tests, CLI) und im Browser – Tests prüfen also exakt das spätere Verhalten.
 *
 * Die Engine ist synchron; der Port ist asynchron (für Worker-RPC). Transaktionen werden deshalb in eine
 * Warteschlange gestellt, damit sich zwei asynchrone Transaktionen nie überlappen.
 */
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import type { SqlTx, SqlValue, StorageInfo, StoragePort } from '@forge/ports';

type Sqlite3 = Awaited<ReturnType<typeof sqlite3InitModule>>;
type DB = InstanceType<Sqlite3['oo1']['DB']>;

let sharedModule: Promise<Sqlite3> | null = null;

/** Lädt das SQLite-Modul einmal pro Laufzeitumgebung. `wasmBinary` erlaubt eingebettetes WASM (ADR-0021). */
export function loadSqlite(opts: { wasmBinary?: Uint8Array } = {}): Promise<Sqlite3> {
  if (!sharedModule) {
    const init = sqlite3InitModule as unknown as (o: object) => Promise<Sqlite3>;
    sharedModule = init({ ...(opts.wasmBinary ? { wasmBinary: opts.wasmBinary } : {}), print: () => {}, printErr: () => {} });
  }
  return sharedModule;
}

/** Fehler der Engine mit erweitertem Ergebniscode (z. B. 2067 = SQLITE_CONSTRAINT_UNIQUE). */
export class SqliteError extends Error {
  constructor(
    message: string,
    readonly resultCode: number,
    readonly codeName: string,
  ) {
    super(message);
    this.name = 'SqliteError';
  }
}

/**
 * Speicherort der Datenbankdatei. `replaceFile` ersetzt die Datei beim Wiederherstellen.
 * WICHTIG: sqlite3_deserialize macht eine Datenbank zur reinen Arbeitsspeicher-Datenbank – für dauerhafte
 * Speicher (OPFS) MUSS daher die Datei ersetzt werden, sonst gingen alle späteren Änderungen verloren.
 */
export interface DbBackend {
  readonly persistent: boolean;
  readonly vfs: string;
  open(sqlite3: Sqlite3, workspaceId: string): DB;
  replaceFile?(workspaceId: string, bytes: Uint8Array): Promise<void>;
}

/** Datenbank im Arbeitsspeicher (Tests, Notbetrieb unter file://). Wiederherstellen per deserialize. */
export const memoryBackend: DbBackend = { persistent: false, vfs: 'memory', open: (sqlite3) => new sqlite3.oo1.DB(':memory:', 'c') };

export class SqliteWasmStorage implements StoragePort {
  private db: DB | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private workspaceId = '';

  constructor(
    private readonly sqlite3: Sqlite3,
    private readonly backend: DbBackend = memoryBackend,
  ) {}

  async open(opts: { workspaceId: string; create?: boolean }): Promise<void> {
    if (this.db) throw new Error('Datenbank ist bereits geöffnet');
    this.workspaceId = opts.workspaceId;
    this.openNow();
  }

  private openNow(): void {
    this.db = this.backend.open(this.sqlite3, this.workspaceId);
    // Nur außerhalb von Transaktionen wirksam – daher beim Öffnen.
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA synchronous = FULL; PRAGMA temp_store = MEMORY;');
  }

  async close(): Promise<void> {
    await this.queue.catch(() => {});
    this.db?.close();
    this.db = null;
  }

  transaction<T>(fn: (tx: SqlTx) => Promise<T>, mode: 'read' | 'write' = 'write'): Promise<T> {
    const run = async (): Promise<T> => {
      const db = this.requireDb();
      db.exec(mode === 'write' ? 'BEGIN IMMEDIATE' : 'BEGIN DEFERRED');
      let open = true;
      const tx: SqlTx = {
        run: async (sql, params) => {
          if (!open) throw new Error('Transaktion ist bereits beendet');
          return { changes: this.wrap(() => db.exec({ sql, bind: bindable(params), returnValue: 'this' }) && db.changes()) as number };
        },
        all: async <R>(sql: string, params?: readonly SqlValue[]) => {
          if (!open) throw new Error('Transaktion ist bereits beendet');
          return this.wrap(() => db.exec({ sql, bind: bindable(params), rowMode: 'object', returnValue: 'resultRows' })) as R[];
        },
      };
      try {
        const result = await fn(tx);
        open = false;
        db.exec('COMMIT');
        return result;
      } catch (e) {
        open = false;
        if (db.isOpen()) db.exec('ROLLBACK');
        throw e;
      }
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  async snapshot(): Promise<Uint8Array> {
    await this.queue.catch(() => {});
    return this.sqlite3.capi.sqlite3_js_db_export(this.requireDb());
  }

  /** Ersetzt die Datenbank durch `bytes`. Läuft in der Warteschlange, also nie während einer Transaktion. */
  restore(bytes: Uint8Array): Promise<void> {
    const run = async () => {
      if (!isSqliteFile(bytes)) throw new SqliteError('Keine SQLite-Datenbankdatei', 26, 'SQLITE_NOTADB');
      const db = this.requireDb();
      if (this.backend.replaceFile) {
        db.close();
        this.db = null;
        try {
          await this.backend.replaceFile(this.workspaceId, bytes);
        } finally {
          this.openNow();
        }
        return;
      }
      const { capi, wasm } = this.sqlite3;
      const p = wasm.allocFromTypedArray(bytes);
      const rc = capi.sqlite3_deserialize(db, 'main', p, bytes.byteLength, bytes.byteLength, capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE);
      if (rc !== 0) {
        wasm.dealloc(p);
        throw new SqliteError(`Wiederherstellen fehlgeschlagen (rc=${rc})`, rc, capi.sqlite3_js_rc_str(rc) ?? String(rc));
      }
      db.exec('PRAGMA foreign_keys = ON;');
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  async info(): Promise<StorageInfo> {
    const db = this.requireDb();
    const pages = Number(db.selectValue('PRAGMA page_count'));
    const size = Number(db.selectValue('PRAGMA page_size'));
    return { engine: 'sqlite-wasm', version: this.sqlite3.version.libVersion, vfs: this.backend.vfs, persistent: this.backend.persistent, sizeBytes: pages * size };
  }

  private requireDb(): DB {
    if (!this.db) throw new Error('Datenbank ist nicht geöffnet');
    return this.db;
  }

  private wrap<T>(fn: () => T): T {
    try {
      return fn();
    } catch (e) {
      const rc = (e as { resultCode?: number }).resultCode;
      if (typeof rc === 'number') {
        const name = this.sqlite3.capi.sqlite3_js_rc_str(rc) ?? String(rc);
        throw new SqliteError((e as Error).message.replace(/^SQLITE_\w+: sqlite3 result code \d+: /, ''), rc, name);
      }
      throw e;
    }
  }
}

/** SQLite-Dateien beginnen mit „SQLite format 3\0“. */
export function isSqliteFile(bytes: Uint8Array): boolean {
  const magic = 'SQLite format 3\u0000';
  if (bytes.byteLength < 100) return false;
  for (let i = 0; i < magic.length; i++) if (bytes[i] !== magic.charCodeAt(i)) return false;
  return true;
}

function bindable(params?: readonly SqlValue[]): SqlValue[] | undefined {
  return params && params.length ? [...params] : undefined;
}

/** Weitere Datenbankdateien im selben OPFS-Pool (ADR-0061): schreiben, löschen, auflisten. */
export interface OpfsDatabaseFiles {
  /** Datei der Datenbank `id` mit `bytes` anlegen oder ersetzen (nicht für die geöffnete Datenbank). */
  write(id: string, bytes: Uint8Array): Promise<void>;
  /** Datei der Datenbank `id` samt Journal löschen (nicht für die geöffnete Datenbank). */
  remove(id: string): void;
  /** Namen der belegten Dateien im Pool. */
  names(): string[];
}

export interface OpenedStorage {
  storage: SqliteWasmStorage;
  persistent: boolean;
  /** Nur bei dauerhaftem Speicher. */
  files?: OpfsDatabaseFiles;
  /** Grund, falls auf den Arbeitsspeicher ausgewichen werden musste. */
  fallbackReason?: string;
}

/**
 * Browser (nur im Worker): Datenbank dauerhaft im OPFS über das VFS `opfs-sahpool` (ADR-0011, Spike S1).
 * Ist OPFS nicht verfügbar (z. B. file://), wird auf den Arbeitsspeicher ausgewichen – mit Begründung.
 */
export async function openOpfsStorage(workspaceId: string, opts: { wasmBinary?: Uint8Array; poolName?: string; minCapacity?: number } = {}): Promise<OpenedStorage> {
  const sqlite3 = await loadSqlite(opts.wasmBinary ? { wasmBinary: opts.wasmBinary } : {});
  try {
    const pool = await sqlite3.installOpfsSAHPoolVfs({ name: opts.poolName ?? 'forge-sahpool', initialCapacity: 12 });
    // Jede Datenbank braucht Plätze für Datei und Journal; mit mehreren Datenbanken (ADR-0061) den Pool vergrößern
    if (opts.minCapacity && opts.minCapacity > 12) await pool.reserveMinimumCapacity(opts.minCapacity);
    const files: OpfsDatabaseFiles = {
      write: async (id, bytes) => {
        if (id === workspaceId) throw new Error('Die geöffnete Datenbank lässt sich so nicht ersetzen');
        if (!isSqliteFile(bytes)) throw new SqliteError('Keine SQLite-Datenbankdatei', 26, 'SQLITE_NOTADB');
        await pool.importDb(`/${id}.sqlite3`, bytes);
      },
      remove: (id) => {
        if (id === workspaceId) throw new Error('Die geöffnete Datenbank lässt sich nicht löschen');
        for (const suffix of ['', '-journal', '-wal']) pool.unlink(`/${id}.sqlite3${suffix}`);
      },
      names: () => pool.getFileNames(),
    };
    const backend: DbBackend = {
      persistent: true,
      vfs: 'opfs-sahpool',
      open: (_s, id) => new pool.OpfsSAHPoolDb(`/${id}.sqlite3`) as unknown as DB,
      replaceFile: async (id, bytes) => {
        await pool.importDb(`/${id}.sqlite3`, bytes);
      },
    };
    const storage = new SqliteWasmStorage(sqlite3, backend);
    await storage.open({ workspaceId, create: true });
    return { storage, persistent: true, files };
  } catch (e) {
    const storage = new SqliteWasmStorage(sqlite3);
    await storage.open({ workspaceId, create: true });
    return { storage, persistent: false, fallbackReason: String((e as Error)?.message ?? e) };
  }
}

/** Bequemer Einstieg für Tests: Speicher-Datenbank, bereits geöffnet. */
export async function createMemoryStorage(workspaceId = 'wsp_test000000'): Promise<SqliteWasmStorage> {
  const s = new SqliteWasmStorage(await loadSqlite());
  await s.open({ workspaceId, create: true });
  return s;
}
export { MemorySnapshotStore, OpfsSnapshotStore } from './snapshots.ts';
export { MemoryBlobStore, OpfsBlobStore } from './blobs.ts';

/** Verzeichnis im OPFS samt Inhalt löschen (Dateien und Schnappschüsse einer gelöschten Datenbank, ADR-0061). */
export async function removeOpfsDirectory(dirName: string): Promise<void> {
  // Adapter läuft im Browser-Worker; der Zugriff auf OPFS ist hier gewollt (kein Kernpaket).
  // eslint-disable-next-line no-restricted-globals
  const root = await navigator.storage.getDirectory();
  try {
    await root.removeEntry(dirName, { recursive: true });
  } catch (e) {
    if ((e as Error)?.name !== 'NotFoundError') throw e;
  }
}

/** Kleine Textdatei im OPFS lesen bzw. schreiben (Verzeichnis der Datenbanken, ADR-0061); null = nicht vorhanden. */
export async function readOpfsText(name: string): Promise<string | null> {
  // eslint-disable-next-line no-restricted-globals
  const root = await navigator.storage.getDirectory();
  try {
    const fh = (await root.getFileHandle(name)) as FileSystemFileHandle;
    return await (await fh.getFile()).text();
  } catch {
    return null;
  }
}

export async function writeOpfsText(name: string, text: string): Promise<void> {
  // eslint-disable-next-line no-restricted-globals
  const root = await navigator.storage.getDirectory();
  const bytes = new TextEncoder().encode(text);
  const fh = (await root.getFileHandle(name, { create: true })) as FileSystemFileHandle & { createSyncAccessHandle(): Promise<{ truncate(n: number): void; write(b: Uint8Array, o: { at: number }): number; flush(): void; close(): void }> };
  const h = await fh.createSyncAccessHandle();
  try {
    h.truncate(0);
    h.write(bytes, { at: 0 });
    h.flush();
  } finally {
    h.close();
  }
}
