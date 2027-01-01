import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { openWorkspace } from '@forge/data-engine';
import { FileBlobStore, FileSnapshotStore, NodeSqliteStorage } from '../src/index.ts';

const root = mkdtempSync(join(tmpdir(), 'cuong-adapter-node-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const fresh = async () => {
  const path = join(root, `${n++}.sqlite3`);
  const s = new NodeSqliteStorage(path);
  await s.open();
  return { s, path };
};

describe('NodeSqliteStorage', () => {
  it('bindet Werte und liefert große Ganzzahlen exakt', async () => {
    const { s } = await fresh();
    await s.transaction(async (tx) => {
      await tx.run('CREATE TABLE t (a INTEGER, b TEXT, c BLOB) STRICT; CREATE INDEX i ON t (a)');
      expect((await tx.run('INSERT INTO t VALUES (?, ?, ?), (?, ?, ?)', [1, 'x', new Uint8Array([7]), 2n ** 60n, null, null])).changes).toBe(2);
    });
    expect(await s.transaction((tx) => tx.all('SELECT * FROM t ORDER BY a'), 'read')).toEqual([{ a: 1, b: 'x', c: new Uint8Array([7]) }, { a: 2n ** 60n, b: null, c: null }]);
    await s.close();
  });

  it('rollt bei Fehlern zurück und nennt Verstöße wie SQLite-WASM', async () => {
    const { s } = await fresh();
    await s.transaction((tx) => tx.run('CREATE TABLE u (a TEXT UNIQUE, b INTEGER CHECK (b > 0), c TEXT REFERENCES u (a)) STRICT'));
    const bad = (sql: string) => s.transaction(async (tx) => void (await tx.run("INSERT INTO u VALUES ('x', 1, NULL)"), await tx.run(sql)));
    await expect(bad("INSERT INTO u VALUES ('x', 1, NULL)")).rejects.toMatchObject({ codeName: 'SQLITE_CONSTRAINT_UNIQUE' });
    await expect(bad("INSERT INTO u VALUES ('y', 0, NULL)")).rejects.toMatchObject({ codeName: 'SQLITE_CONSTRAINT_CHECK' });
    await expect(bad("INSERT INTO u VALUES ('y', 1, 'fehlt')")).rejects.toMatchObject({ codeName: 'SQLITE_CONSTRAINT_FOREIGNKEY' });
    expect(await s.transaction((tx) => tx.all('SELECT count(*) AS n FROM u'), 'read')).toEqual([{ n: 0 }]);
    await s.close();
  });

  it('Daten überstehen Schließen und Öffnen; ein zweiter Zugriff auf dieselbe Datei wird abgelehnt', async () => {
    const { s, path } = await fresh();
    await s.transaction((tx) => tx.run('CREATE TABLE k (v TEXT) STRICT'));
    await expect(new NodeSqliteStorage(path).open()).rejects.toMatchObject({ codeName: 'SQLITE_BUSY' });
    await s.close();
    const again = new NodeSqliteStorage(path);
    await again.open();
    expect(await again.transaction((tx) => tx.all('SELECT * FROM k'), 'read')).toEqual([]);
    await again.close();
  });

  it('Schnappschuss öffnet im Browser-SQLite und umgekehrt (gleiches Dateiformat)', async () => {
    const { s } = await fresh();
    const ws = await openWorkspace(s);
    const wasm = await createMemoryStorage();
    await wasm.restore(await s.snapshot());
    const back = await openWorkspace(wasm);
    expect(ws.ok && back.ok && back.value.id === ws.value.id).toBe(true);
    await wasm.transaction((tx) => tx.run("CREATE TABLE aus_dem_browser (v TEXT) STRICT"));
    await s.restore(await wasm.snapshot());
    expect(await s.transaction((tx) => tx.all("SELECT name FROM sqlite_master WHERE name = 'aus_dem_browser'"), 'read')).toHaveLength(1);
    expect(await s.transaction((tx) => tx.all('PRAGMA foreign_keys'), 'read')).toEqual([{ foreign_keys: 1 }]);
    await expect(s.restore(new Uint8Array(200))).rejects.toMatchObject({ codeName: 'SQLITE_NOTADB' });
    expect(await s.transaction((tx) => tx.all("SELECT name FROM sqlite_master WHERE name = 'aus_dem_browser'"), 'read')).toHaveLength(1);
    await s.close();
  });
});

describe('Dateien und Schnappschüsse im Dateisystem', () => {
  it('beschädigte Datei gilt als nicht vorhanden und wird beim nächsten Ablegen ersetzt', async () => {
    const dir = join(root, 'blobs');
    const b = new FileBlobStore(dir);
    const { sha256 } = await b.put(new Uint8Array([1, 2, 3]));
    expect(await b.get(sha256)).toEqual(new Uint8Array([1, 2, 3]));
    writeFileSync(join(dir, sha256.slice(0, 2), sha256), 'kaputt');
    expect(await b.get(sha256)).toBeNull();
    await b.put(new Uint8Array([1, 2, 3]));
    expect(await b.get(sha256)).toEqual(new Uint8Array([1, 2, 3]));
    const all = [];
    for await (const x of b.list()) all.push(x);
    expect(all).toEqual([{ sha256, size: 3 }]);
    await b.delete(sha256);
    expect(await b.has(sha256)).toBe(false);
    await expect(b.get('../../etc/passwd')).rejects.toThrow('Ungültiger Blob-Schlüssel');
  });

  it('behält die neuesten Schnappschüsse, neueste zuerst', async () => {
    const dir = join(root, 'snaps');
    const s = new FileSnapshotStore(dir, 2);
    for (const d of [1, 2, 3]) await s.put(new Uint8Array([d]), { reason: `Nr. ${d}`, createdAt: `2027-01-0${d}T00:00:00.000Z` });
    const l = await s.list();
    expect(l.map((x) => x.reason)).toEqual(['Nr. 3', 'Nr. 2']);
    expect(await s.get(l[0]!.ref)).toEqual(new Uint8Array([3]));
    expect(await s.get('../konto')).toBeNull();
    expect(readdirSync(dir)).toHaveLength(4);
  });
});
