/**
 * StoragePort auf einer SQLite-Datei über das in Node eingebaute `node:sqlite` (ADR-0113). Verhält sich wie der
 * SQLite-WASM-Adapter: eine Verbindung, Transaktionen in einer Warteschlange, gleiche Fehlernamen und Werte – der gleiche
 * Kern liest und schreibt also dasselbe Dateiformat wie im Browser.
 *
 * Journalmodus TRUNCATE statt WAL: Bei einer einzigen Verbindung bringt WAL nichts, und die Datei bleibt für sich allein
 * vollständig – Schnappschüsse lassen sich so auch im Browser öffnen. `locking_mode = EXCLUSIVE` verhindert, dass ein zweiter
 * Server dieselbe Datei öffnet.
 */
import { closeSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { SqlTx, SqlValue, StorageInfo, StoragePort } from '@forge/ports';

type Sqlite = typeof import('node:sqlite');
let sqliteModule: Sqlite | null = null;
/** Erst beim Öffnen laden: Ältere Node-Versionen kennen das Modul nicht, der Server meldet das verständlich. */
const sqlite = (): Sqlite => (sqliteModule ??= createRequire(import.meta.url)('node:sqlite') as Sqlite);

/** Erweiterte Ergebniscodes, die der Kern unterscheidet (packages/data-engine/src/errors.ts), und übliche Betriebsfehler. */
const CODE_NAMES: Record<number, string> = {
  5: 'SQLITE_BUSY',
  10: 'SQLITE_IOERR',
  11: 'SQLITE_CORRUPT',
  13: 'SQLITE_FULL',
  26: 'SQLITE_NOTADB',
  275: 'SQLITE_CONSTRAINT_CHECK',
  787: 'SQLITE_CONSTRAINT_FOREIGNKEY',
  1299: 'SQLITE_CONSTRAINT_NOTNULL',
  1555: 'SQLITE_CONSTRAINT_PRIMARYKEY',
  1811: 'SQLITE_CONSTRAINT_TRIGGER',
  2067: 'SQLITE_CONSTRAINT_UNIQUE',
};

export class NodeSqliteError extends Error {
  constructor(
    message: string,
    readonly resultCode: number,
    readonly codeName: string,
  ) {
    super(message);
    this.name = 'SqliteError';
  }
}

function wrap<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    const rc = (e as { errcode?: unknown }).errcode;
    if (typeof rc === 'number') throw new NodeSqliteError((e as Error).message, rc, CODE_NAMES[rc] ?? CODE_NAMES[rc & 0xff] ?? `SQLITE_${rc}`);
    throw e;
  }
}

const bindable = (params: readonly SqlValue[]): SQLInputValue[] => params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? Number(p) : p));

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
/** Ganze Zahlen als number, solange sie exakt sind, sonst als BigInt – wie SQLite-WASM. */
const plainInteger = (v: bigint) => (v <= MAX_SAFE && v >= -MAX_SAFE ? Number(v) : v);

export function isSqliteFile(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 100 && new TextDecoder('latin1').decode(bytes.subarray(0, 16)) === 'SQLite format 3\u0000';
}

/** Datei vollständig schreiben und erst dann an ihren Platz stellen: Ein Abbruch hinterlässt nie eine halbe Datei. */
export function writeFileAtomic(path: string, bytes: Uint8Array): void {
  const tmp = `${path}.neu`;
  const fd = openSync(tmp, 'w', 0o600);
  try {
    for (let at = 0; at < bytes.byteLength; ) at += writeSync(fd, bytes, at);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
  try {
    const dir = openSync(dirname(path), 'r');
    try {
      fsyncSync(dir);
    } finally {
      closeSync(dir);
    }
  } catch {
    /* Verzeichnis-Sync gibt es nicht auf jedem System */
  }
}

export class NodeSqliteStorage implements StoragePort {
  private db: DatabaseSync | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  /** `temporary`: Datei beim Schließen löschen (Backup-Prüfungen). */
  constructor(
    private readonly path: string,
    private readonly opts: { temporary?: boolean } = {},
  ) {}

  async open(): Promise<void> {
    if (this.db) throw new Error('Datenbank ist bereits geöffnet');
    this.openNow();
  }

  private openNow(): void {
    const db = wrap(() => new (sqlite().DatabaseSync)(this.path));
    try {
      // Nur außerhalb von Transaktionen wirksam – daher beim Öffnen. BEGIN IMMEDIATE nimmt die exklusive Sperre sofort.
      wrap(() => db.exec(`PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = TRUNCATE; PRAGMA foreign_keys = ON; PRAGMA synchronous = FULL;${process.platform === 'darwin' ? ' PRAGMA fullfsync = ON;' : ''} PRAGMA temp_store = MEMORY; BEGIN EXCLUSIVE; COMMIT;`));
    } catch (e) {
      db.close();
      throw e;
    }
    this.db = db;
  }

  async close(): Promise<void> {
    await this.queue.catch(() => {});
    this.db?.close();
    this.db = null;
    if (this.opts.temporary) for (const suffix of ['', '-journal']) rmSync(this.path + suffix, { force: true });
  }

  private enqueue<T>(run: () => T | Promise<T>): Promise<T> {
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  transaction<T>(fn: (tx: SqlTx) => Promise<T>, mode: 'read' | 'write' = 'write'): Promise<T> {
    return this.enqueue(async () => {
      const db = this.requireDb();
      wrap(() => db.exec(mode === 'write' ? 'BEGIN IMMEDIATE' : 'BEGIN DEFERRED'));
      let open = true;
      const check = () => {
        if (!open) throw new Error('Transaktion ist bereits beendet');
      };
      const tx: SqlTx = {
        run: async (sql, params) => {
          check();
          return wrap(() => {
            if (params?.length) return { changes: Number(db.prepare(sql).run(...bindable(params)).changes) };
            // Ohne Parameter dürfen mehrere Anweisungen in einem Text stehen (Migrationen)
            db.exec(sql);
            return { changes: Number(db.prepare('SELECT changes() AS n').get()?.n ?? 0) };
          });
        },
        all: async <R>(sql: string, params?: readonly SqlValue[]) => {
          check();
          return wrap(() => {
            const st = db.prepare(sql);
            st.setReadBigInts(true);
            const rows: Record<string, unknown>[] = [];
            for (const r of st.iterate(...bindable(params ?? []))) {
              const row: Record<string, unknown> = {};
              for (const k of Object.keys(r)) {
                const v = r[k];
                row[k] = typeof v === 'bigint' ? plainInteger(v) : v;
              }
              rows.push(row);
            }
            return rows as R[];
          });
        },
      };
      try {
        const result = await fn(tx);
        open = false;
        wrap(() => db.exec('COMMIT'));
        return result;
      } catch (e) {
        open = false;
        if (db.isTransaction) db.exec('ROLLBACK');
        throw e;
      }
    });
  }

  snapshot(): Promise<Uint8Array> {
    // In der Warteschlange und ohne offene Transaktion ist die Datei für sich allein vollständig (kein WAL).
    return this.enqueue(() => {
      this.requireDb();
      return new Uint8Array(readFileSync(this.path));
    });
  }

  restore(bytes: Uint8Array): Promise<void> {
    return this.enqueue(() => {
      if (!isSqliteFile(bytes)) throw new NodeSqliteError('Keine SQLite-Datenbankdatei', 26, 'SQLITE_NOTADB');
      this.requireDb().close();
      this.db = null;
      try {
        rmSync(`${this.path}-journal`, { force: true });
        writeFileAtomic(this.path, bytes);
      } finally {
        this.openNow();
      }
    });
  }

  async info(): Promise<StorageInfo> {
    const version = String(this.requireDb().prepare('SELECT sqlite_version() AS v').get()?.v ?? '');
    return { engine: 'node:sqlite', version, vfs: 'Datei', persistent: !this.opts.temporary, sizeBytes: statSync(this.path).size };
  }

  private requireDb(): DatabaseSync {
    if (!this.db) throw new Error('Datenbank ist nicht geöffnet');
    return this.db;
  }
}
