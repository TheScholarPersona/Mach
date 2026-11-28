/// <reference lib="webworker" />
/**
 * Datenbank-Worker des Spikes. Wird als Inline-Worker (Blob-URL) aus der Einzeldatei gestartet.
 * Prüft: SQLite-WASM aus eingebetteten Bytes, VFS opfs-sahpool, SQLite-Funktionen, Persistenz, Leistung.
 */
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { gunzipSync } from 'fflate';
import type { BenchResult, Check, InitResult, LaunchResult, Req, Res } from './protocol';

type Sqlite3 = Awaited<ReturnType<typeof sqlite3InitModule>>;
type DB = InstanceType<Sqlite3['oo1']['DB']>;

const DB_FILE = '/forge-spike.sqlite3';
let sqlite3: Sqlite3 | null = null;
let pool: Awaited<ReturnType<Sqlite3['installOpfsSAHPoolVfs']>> | null = null;
let db: DB | null = null;

const now = () => performance.now();
const round = (ms: number) => Math.round(ms * 10) / 10;

async function gunzip(gz: Uint8Array): Promise<{ bytes: Uint8Array; method: InitResult['decompress']['method'] }> {
  if (typeof DecompressionStream !== 'undefined') {
    try {
      const stream = new Blob([gz as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
      return { bytes: new Uint8Array(await new Response(stream).arrayBuffer()), method: 'DecompressionStream' };
    } catch {
      /* Fallback unten */
    }
  }
  return { bytes: gunzipSync(gz), method: 'fflate' };
}

function requireDb(): DB {
  if (!db) throw new Error('Datenbank nicht initialisiert');
  return db;
}

async function init(wasmGz: Uint8Array): Promise<InitResult> {
  const t0 = now();
  const { bytes, method } = await gunzip(wasmGz);
  const t1 = now();
  // Die mitgelieferten Typen deklarieren keine Optionen; die Laufzeit reicht sie an Emscripten weiter
  // (Module.wasmBinary), siehe dist/index.mjs der Bibliothek.
  const initWithOptions = sqlite3InitModule as unknown as (opts: {
    wasmBinary: Uint8Array;
    print?: (...a: unknown[]) => void;
    printErr?: (...a: unknown[]) => void;
  }) => ReturnType<typeof sqlite3InitModule>;
  sqlite3 = await initWithOptions({
    wasmBinary: bytes,
    print: () => {},
    printErr: (...a: unknown[]) => console.warn('[sqlite]', ...a),
  });
  const t2 = now();

  const vfs: InitResult['vfs'] = { name: 'memory', ms: 0 };
  try {
    const t = now();
    pool = await sqlite3.installOpfsSAHPoolVfs({ name: 'forge-spike-sahpool', initialCapacity: 10 });
    db = new pool.OpfsSAHPoolDb(DB_FILE);
    vfs.name = 'opfs-sahpool';
    vfs.ms = round(now() - t);
    vfs.fileCount = pool.getFileCount();
    vfs.capacity = pool.getCapacity();
  } catch (e) {
    vfs.error = String((e as Error)?.message ?? e);
    db = new sqlite3.oo1.DB(':memory:', 'c');
  }
  const d = requireDb();
  d.exec('PRAGMA foreign_keys = ON; PRAGMA synchronous = FULL;');

  return {
    sqliteVersion: sqlite3.version.libVersion,
    decompress: { method, ms: round(t1 - t0), bytes: bytes.length },
    wasmInitMs: round(t2 - t1),
    vfs,
    persistent: vfs.name === 'opfs-sahpool',
  };
}

function check(name: string, fn: () => string | boolean | void): Check {
  const t = now();
  try {
    const r = fn();
    if (r === false) return { name, ok: false, ms: round(now() - t) };
    return { name, ok: true, detail: typeof r === 'string' ? r : undefined, ms: round(now() - t) };
  } catch (e) {
    return { name, ok: false, detail: String((e as Error)?.message ?? e), ms: round(now() - t) };
  }
}

function expectError(fn: () => void): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

function features(): Check[] {
  const d = requireDb();
  const v = (sql: string) => d.selectValue(sql);
  return [
    check('sqlite_version()', () => String(v('select sqlite_version()'))),
    check('journal_mode', () => String(v('PRAGMA journal_mode'))),
    check('foreign_keys aktiv', () => v('PRAGMA foreign_keys') === 1),
    check('STRICT-Tabellen erzwingen Typen', () => {
      d.exec('DROP TABLE IF EXISTS temp.s; CREATE TEMP TABLE s (a INTEGER) STRICT;');
      return expectError(() => d.exec("INSERT INTO temp.s VALUES ('kein int')"));
    }),
    check('Fremdschlüssel werden geprüft', () => {
      d.exec('DROP TABLE IF EXISTS temp.c; DROP TABLE IF EXISTS temp.p; CREATE TEMP TABLE p (id TEXT PRIMARY KEY) STRICT; CREATE TEMP TABLE c (pid TEXT REFERENCES p(id)) STRICT;');
      return expectError(() => d.exec("INSERT INTO temp.c VALUES ('fehlt')"));
    }),
    check('JSON-Funktionen (json_extract, json_each)', () => {
      const a = v(`select json_extract('{"a":[1,2,3]}', '$.a[1]')`);
      const n = v(`select count(*) from json_each('["opt_a","opt_b"]')`);
      return a === 2 && n === 2;
    }),
    check('FTS5 verfügbar', () => {
      d.exec("DROP TABLE IF EXISTS temp.f; CREATE VIRTUAL TABLE temp.f USING fts5(x); INSERT INTO temp.f VALUES ('Kilometerstand Fahrzeug');");
      return v("select count(*) from temp.f where f match 'fahrzeug'") === 1;
    }),
    check('ALTER TABLE DROP COLUMN', () => {
      d.exec('DROP TABLE IF EXISTS temp.dc; CREATE TEMP TABLE dc (a INTEGER, b TEXT); ALTER TABLE temp.dc DROP COLUMN b;');
      return v("select count(*) from pragma_table_info('dc') where name='b'") === 0;
    }),
    check('Partieller Unique-Index (WHERE _deleted_at IS NULL)', () => {
      d.exec(`DROP TABLE IF EXISTS temp.u; CREATE TEMP TABLE u (k TEXT, _deleted_at TEXT) STRICT;
        CREATE UNIQUE INDEX temp.u_k ON u(k) WHERE _deleted_at IS NULL;
        INSERT INTO temp.u VALUES ('x', '2026-01-01'), ('x', NULL);`);
      return expectError(() => d.exec("INSERT INTO temp.u VALUES ('x', NULL)"));
    }),
    check('RETURNING', () => {
      d.exec('DROP TABLE IF EXISTS temp.r; CREATE TEMP TABLE r (a INTEGER) STRICT;');
      const rows = d.exec({ sql: 'INSERT INTO temp.r VALUES (42) RETURNING a', returnValue: 'resultRows' });
      return (rows[0] as unknown[])[0] === 42;
    }),
    check('64-Bit-Ganzzahlen (Cent-Beträge)', () => {
      const big = d.selectValue('select 9007199254740993');
      return `selectValue liefert ${typeof big}: ${String(big)}`;
    }),
    check('Transaktion mit Rollback', () => {
      d.exec('DROP TABLE IF EXISTS temp.tx; CREATE TEMP TABLE tx (a INTEGER) STRICT;');
      try {
        d.transaction((t) => {
          t.exec('INSERT INTO temp.tx VALUES (1)');
          throw new Error('Abbruch');
        });
      } catch {
        /* erwartet */
      }
      return v('select count(*) from temp.tx') === 0;
    }),
    check('VACUUM INTO (Snapshot)', () => {
      if (!pool) return 'nicht geprüft (kein OPFS)';
      const target = '/forge-spike-snapshot.sqlite3';
      try {
        pool.unlink(target);
      } catch {
        /* nicht vorhanden */
      }
      d.exec(`VACUUM INTO '${target}'`);
      const size = pool.exportFile(target).byteLength;
      pool.unlink(target);
      return `${size} Bytes`;
    }),
    check('integrity_check', () => String(v('PRAGMA integrity_check'))),
  ];
}

function launch(ua: string, origin: string): LaunchResult {
  const d = requireDb();
  d.exec(`CREATE TABLE IF NOT EXISTS launches (
    seq INTEGER PRIMARY KEY, at TEXT NOT NULL, ua TEXT NOT NULL, origin TEXT NOT NULL) STRICT`);
  const previous = d.selectValue('select at from launches order by seq desc limit 1') as string | undefined;
  d.exec({ sql: 'INSERT INTO launches (at, ua, origin) VALUES (?, ?, ?)', bind: [new Date().toISOString(), ua, origin] });
  const origins = d.exec({ sql: 'select distinct origin from launches', returnValue: 'resultRows' }) as unknown[][];
  return {
    count: Number(d.selectValue('select count(*) from launches')),
    first: String(d.selectValue('select at from launches order by seq limit 1')),
    previous: previous ?? null,
    distinctOrigins: origins.map((r) => String(r[0])),
  };
}

function randomId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

function insertRows(d: DB, table: string, n: number) {
  d.transaction((t) => {
    const st = t.prepare(`INSERT INTO ${table} (id, cat, title, amount, created) VALUES (?, ?, ?, ?, ?)`);
    try {
      const created = new Date().toISOString();
      for (let i = 0; i < n; i++) {
        st.bind([randomId(), i % 20, `Datensatz ${i}`, (i * 7919) % 10_000_000, created]).stepReset();
      }
    } finally {
      st.finalize();
    }
  });
}

function bench(): BenchResult {
  const d = requireDb();
  const ddl = (name: string) =>
    `CREATE TABLE IF NOT EXISTS ${name} (id TEXT PRIMARY KEY NOT NULL, cat INTEGER NOT NULL, title TEXT NOT NULL, amount INTEGER NOT NULL, created TEXT NOT NULL) STRICT`;

  d.exec(`DROP TABLE IF EXISTS bench_tmp; ${ddl('bench_tmp')}`);
  let t = now();
  insertRows(d, 'bench_tmp', 10_000);
  const insert10kMs = round(now() - t);
  d.exec('DROP TABLE bench_tmp');

  d.exec(`${ddl('bench')}; CREATE INDEX IF NOT EXISTS bench_cat_amount ON bench(cat, amount);`);
  const existing = Number(d.selectValue('select count(*) from bench'));
  t = now();
  if (existing < 100_000) insertRows(d, 'bench', 100_000 - existing);
  const seedMs = round(now() - t);

  t = now();
  d.exec({ sql: 'SELECT id, title, amount FROM bench WHERE cat = ? AND amount >= ? ORDER BY amount DESC LIMIT 100', bind: [7, 1_000_000], returnValue: 'resultRows' });
  const queryFilterSortMs = round(now() - t);

  t = now();
  d.exec({ sql: 'SELECT cat, count(*), sum(amount) FROM bench GROUP BY cat', returnValue: 'resultRows' });
  const queryAggregateMs = round(now() - t);

  return {
    insert10kMs,
    rowsTotal: Number(d.selectValue('select count(*) from bench')),
    seedMs,
    queryFilterSortMs,
    queryAggregateMs,
    dbBytes: pool ? pool.exportFile(DB_FILE).byteLength : null,
  };
}

async function handle(req: Req): Promise<unknown> {
  switch (req.cmd) {
    case 'init':
      return init(req.wasmGz);
    case 'features':
      return features();
    case 'launch':
      return launch(req.ua, req.origin);
    case 'bench':
      return bench();
    case 'integrity':
      return requireDb().selectValue('PRAGMA integrity_check');
    case 'export': {
      if (!pool) throw new Error('Kein OPFS – Export der Datei nicht möglich');
      return pool.exportFile(DB_FILE);
    }
    case 'wipe': {
      db?.close();
      db = null;
      if (pool) await pool.wipeFiles();
      return true;
    }
  }
}

self.onmessage = async (ev: MessageEvent<Req>) => {
  const req = ev.data;
  let res: Res;
  try {
    res = { id: req.id, ok: true, result: await handle(req) };
  } catch (e) {
    res = { id: req.id, ok: false, error: String((e as Error)?.message ?? e) };
  }
  const transfer = res.ok && res.result instanceof Uint8Array ? [res.result.buffer] : [];
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(res, transfer);
};
