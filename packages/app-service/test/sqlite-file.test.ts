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
    expect(out.blobCount).toBe(0);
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

  it('zählt Anhänge, die nicht enthalten sind, und meldet sie beim Öffnen', async () => {
    const { ws, user } = await setup();
    const { registerBlob } = await import('@forge/data-engine');
    await ws.storage.transaction((tx) => registerBlob(tx, { sha256: 'a'.repeat(64), size: 3, mime: 'image/png', createdAt: '2026-01-01T00:00:00.000Z' }));
    const out = unwrap(await user.exportSqlite());
    expect(out.blobCount).toBe(1);
    const v = await verifySqlite(out.bytes, { openTempStorage: temp });
    expect(v.ok).toBe(true);
    expect(v.warnings.join()).toMatch(/1 Dateien \(Anhänge, Bilder\) sind in einer SQLite-Datei nicht enthalten/);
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
