import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MemoryBlobStore, createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { looksLikeSqlite, verifySqlite } from '@forge/vault';
import { ForgeService, databaseFileName } from '../src/index.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const KZ = 'fld_9b1n3m5k7j';
const temp = () => createMemoryStorage('wsp_tmp0000000');

async function setup(name = 'Privat') {
  const ws = unwrap(await openWorkspace(await createMemoryStorage(), { name }));
  const blobs = new MemoryBlobStore();
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', blobs, openTempStorage: temp });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  unwrap(await designer.installApp(JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8')) as AppDefinition));
  await designer.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [KZ]: 'M-SQ 1', fld_3n9v0r2k1a: 'VW' } as never });
  return { ws, svc, designer, user: svc.session({ actor: 'user:local', role: 'user', origin: 'ui' }) };
}

describe('SQLite-Datei speichern und wieder öffnen (ADR-0064)', () => {
  it('liefert eine echte SQLite-Datei, die geprüft und als Datenbank wieder geöffnet werden kann', async () => {
    const { user } = await setup('Mein Büro');
    const out = unwrap(await user.exportSqlite());
    expect(looksLikeSqlite(out.bytes)).toBe(true);
    expect(out.fileName).toMatch(/^cuong-mein-büro-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.sqlite3$/);
    expect([out.blobCount, out.missingBlobs]).toEqual([0, 0]);
    expect(databaseFileName('Kunden 2026', out.fileName)).toMatch(/^cuong-kunden-2026-\d{4}-.*\.sqlite3$/);

    const other = await setup('Anderes');
    const v = await other.designer.verifyBackup(out.bytes);
    expect(v.errors).toEqual([]);
    expect(v.ok).toBe(true);
    expect(v.summary?.workspaceName).toBe('Mein Büro');
    expect(v.summary?.apps[0]?.tables[0]).toEqual({ name: 'Fahrzeuge', records: 1 });
    unwrap(await other.designer.restoreVerified(v.sqlite!, v.blobs));
    expect((await other.user.query(APP, { tableId: FZ })).records.map((r) => r.values[KZ])).toEqual(['M-SQ 1']);
  });

  it('lehnt fremde SQLite-Dateien ab, ohne sie zu verändern', async () => {
    const foreign = await createMemoryStorage('wsp_foreign0000');
    await foreign.transaction(async (tx) => { await tx.run('CREATE TABLE kunden (name TEXT)'); await tx.run("INSERT INTO kunden VALUES ('A')"); });
    const bytes = await foreign.snapshot();
    const copy = bytes.slice();
    const v = await verifySqlite(bytes, { openTempStorage: temp });
    expect(v.ok).toBe(false);
    expect(v.errors[0]).toMatch(/Keine CUONG-OS-Datenbank/);
    expect(v.sqlite).toBeUndefined();
    expect(bytes).toEqual(copy);
    expect((await verifySqlite(new TextEncoder().encode('kein sqlite'), { openTempStorage: temp })).errors[0]).toMatch(/keine SQLite-Datenbank/);
  });

  it('enthält alle Dateien und stellt sie beim Öffnen wieder her', async () => {
    const { ws, svc, user } = await setup();
    const { registerBlob, readEmbeddedBlobs, listBlobMeta } = await import('@forge/data-engine');
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const put = await svc.options.blobs!.put(png);
    await ws.storage.transaction((tx) => registerBlob(tx, { sha256: put.sha256, size: put.size, mime: 'image/png', createdAt: '2026-01-01T00:00:00.000Z' }));
    await ws.storage.transaction((tx) => registerBlob(tx, { sha256: 'a'.repeat(64), size: 3, mime: 'text/plain', createdAt: '2026-01-01T00:00:00.000Z' }));
    const before = await ws.storage.snapshot();
    const out = unwrap(await user.exportSqlite());
    expect([out.blobCount, out.missingBlobs]).toEqual([1, 1]);
    expect(await ws.storage.snapshot()).toEqual(before); // geöffnete Datenbank unverändert

    // In der Datei selbst lesbar (z. B. mit DB Browser for SQLite)
    const raw = await createMemoryStorage('wsp_raw00000000');
    await raw.restore(out.bytes);
    expect((await raw.transaction(readEmbeddedBlobs, 'read'))).toEqual([{ sha256: put.sha256, bytes: png }]);

    const v = await verifySqlite(out.bytes, { openTempStorage: temp });
    expect(v.ok).toBe(true);
    expect(v.blobs).toEqual({ [put.sha256]: png });
    expect(v.warnings.join()).toMatch(/1 Dateien \(Anhänge, Bilder\) fehlten schon beim Speichern/);
    // Zurückgegebene Datenbank ist ohne Einbettung, mit denselben Metadaten
    const clean = await createMemoryStorage('wsp_clean000000');
    await clean.restore(v.sqlite!);
    expect(await clean.transaction(readEmbeddedBlobs, 'read')).toEqual([]);
    expect((await clean.transaction(listBlobMeta, 'read')).length).toBe(2);

    const other = await setup('Anderes');
    unwrap(await other.designer.restoreVerified(v.sqlite!, v.blobs));
    expect(await other.svc.options.blobs!.get(put.sha256)).toEqual(png);
  });

  it('lehnt eine veränderte eingebettete Datei ab', async () => {
    const { ws, svc, user } = await setup();
    const { registerBlob, writeEmbeddedBlobs } = await import('@forge/data-engine');
    const put = await svc.options.blobs!.put(new Uint8Array([1, 2, 3]));
    await ws.storage.transaction((tx) => registerBlob(tx, { sha256: put.sha256, size: put.size, mime: 'image/png', createdAt: '2026-01-01T00:00:00.000Z' }));
    const out = unwrap(await user.exportSqlite());
    const t = await createMemoryStorage('wsp_tamper00000');
    await t.restore(out.bytes);
    await t.transaction((tx) => writeEmbeddedBlobs(tx, [{ sha256: put.sha256, bytes: new Uint8Array([9, 9, 9]) }]));
    const v = await verifySqlite(await t.snapshot(), { openTempStorage: temp });
    expect(v.ok).toBe(false);
    expect(v.errors[0]).toMatch(/Eingebettete Datei beschädigt oder verändert/);
  });

  it('wird abgelehnt, solange Backup-Schutz eingeschaltet ist', async () => {
    const { designer, user } = await setup();
    const key = await designer.newBackupKey();
    unwrap(await designer.setBackupProtection({ kind: 'key', identity: key.identity }));
    const r = await user.exportSqlite();
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('backup.sqlite_protected');
  });
});
