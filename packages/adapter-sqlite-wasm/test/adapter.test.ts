import { describe, expect, it } from 'vitest';
import { SqliteError, createMemoryStorage } from '../src/index.ts';

describe('SqliteWasmStorage', () => {
  it('führt Transaktionen aus und bindet Parameter inkl. BigInt', async () => {
    const s = await createMemoryStorage();
    await s.transaction(async (tx) => {
      await tx.run('CREATE TABLE t (a INTEGER, b TEXT) STRICT');
      const r = await tx.run('INSERT INTO t VALUES (?, ?), (?, ?)', [1, 'x', 2n ** 60n, null]);
      expect(r.changes).toBe(2);
    });
    const rows = await s.transaction((tx) => tx.all('SELECT a, b FROM t ORDER BY a'), 'read');
    expect(rows).toEqual([{ a: 1, b: 'x' }, { a: 2n ** 60n, b: null }]);
    const info = await s.info();
    expect(info.version).toBe('3.54.1');
  });

  it('rollt bei Fehlern zurück und übersetzt Constraint-Fehler', async () => {
    const s = await createMemoryStorage();
    await s.transaction((tx) => tx.run('CREATE TABLE u (a TEXT UNIQUE) STRICT'));
    const p = s.transaction(async (tx) => {
      await tx.run("INSERT INTO u VALUES ('x')");
      await tx.run("INSERT INTO u VALUES ('x')");
    });
    await expect(p).rejects.toBeInstanceOf(SqliteError);
    await expect(p).rejects.toMatchObject({ codeName: 'SQLITE_CONSTRAINT_UNIQUE' });
    const n = await s.transaction((tx) => tx.all<{ n: number }>('SELECT count(*) AS n FROM u'), 'read');
    expect(n[0]!.n).toBe(0);
  });

  it('serialisiert gleichzeitige Transaktionen', async () => {
    const s = await createMemoryStorage();
    await s.transaction((tx) => tx.run('CREATE TABLE c (n INTEGER) STRICT'));
    await s.transaction((tx) => tx.run('INSERT INTO c VALUES (0)'));
    await Promise.all(
      Array.from({ length: 20 }, () =>
        s.transaction(async (tx) => {
          const [row] = await tx.all<{ n: number }>('SELECT n FROM c');
          await new Promise((r) => setTimeout(r, 1));
          await tx.run('UPDATE c SET n = ?', [row!.n + 1]);
        }),
      ),
    );
    const [row] = await s.transaction((tx) => tx.all<{ n: number }>('SELECT n FROM c'), 'read');
    expect(row!.n).toBe(20);
  });

  it('Schnappschuss und Wiederherstellung', async () => {
    const s = await createMemoryStorage();
    await s.transaction(async (tx) => {
      await tx.run('CREATE TABLE k (v TEXT) STRICT');
      await tx.run("INSERT INTO k VALUES ('vorher')");
    });
    const snap = await s.snapshot();
    await s.transaction((tx) => tx.run("UPDATE k SET v = 'nachher'"));
    await s.restore(snap);
    const rows = await s.transaction((tx) => tx.all('SELECT v FROM k'), 'read');
    expect(rows).toEqual([{ v: 'vorher' }]);
    const fk = await s.transaction((tx) => tx.all<{ foreign_keys: number }>('PRAGMA foreign_keys'), 'read');
    expect(fk[0]!.foreign_keys).toBe(1);
  });
});
