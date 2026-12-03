import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { PLATFORM_SCHEMA_VERSION, openWorkspace, platformVersion } from '../src/index.ts';

describe('Workspace und Plattformschema', () => {
  it('legt Schema, Workspace und lokales Gerät an und erkennt sie beim erneuten Öffnen', async () => {
    const storage = await createMemoryStorage();
    const a = unwrap(await openWorkspace(storage, { name: 'Privat' }));
    expect(await storage.transaction(platformVersion, 'read')).toBe(PLATFORM_SCHEMA_VERSION);
    expect(a.id).toMatch(/^wsp_/);
    expect(a.deviceId).toMatch(/^dev_/);
    const b = unwrap(await openWorkspace(storage));
    expect([b.id, b.deviceId, b.name]).toEqual([a.id, a.deviceId, 'Privat']);
  });

  it('setzt die HLC hinter den letzten Journal-Eintrag (auch bei zurückgestellter Uhr)', async () => {
    const storage = await createMemoryStorage();
    const ws = unwrap(await openWorkspace(storage));
    const future = `9999999999999-0000-${ws.deviceId}`;
    await storage.transaction((tx) =>
      tx.run("INSERT INTO _forge_journal (op_id, hlc, device_id, actor, tx_id, kind, payload) VALUES ('x', ?, ?, 'test', 't', 'record.insert', '{}')", [future, ws.deviceId]),
    );
    const again = unwrap(await openWorkspace(storage));
    expect(again.hlc.now() > future).toBe(true);
  });

  it('öffnet keine Datenbank einer neueren CUONG-OS-Version', async () => {
    const storage = await createMemoryStorage();
    await storage.transaction((tx) => tx.run('PRAGMA user_version = 999'));
    const r = await openWorkspace(storage);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error.code).toBe('platform.too_new');
  });
});

describe('Geräteidentität nach Wiederherstellung', () => {
  it('behält die eigene Geräte-ID, das Gerät aus dem Backup wird fremd', async () => {
    const a = unwrap(await openWorkspace(await createMemoryStorage()));
    const backupOfA = await a.storage.snapshot();
    const storageB = await createMemoryStorage();
    const b = unwrap(await openWorkspace(storageB));
    await storageB.restore(backupOfA);
    const after = unwrap(await openWorkspace(storageB, { keepDeviceId: b.deviceId }));
    expect(after.deviceId).toBe(b.deviceId);
    expect(after.id).toBe(a.id); // Workspace stammt aus dem Backup
    const devices = await storageB.transaction((tx) => tx.all<{ id: string; is_local: number }>('SELECT id, is_local FROM _forge_device ORDER BY is_local'), 'read');
    expect(devices).toEqual([{ id: a.deviceId, is_local: 0 }, { id: b.deviceId, is_local: 1 }]);
  });
});

describe('Plattformmigration 1 → 2 mit Bestandsdaten', () => {
  it('erhält Journal und Workspace, ergänzt client_op_id und Entwurfstabelle, legt Schnappschuss an', async () => {
    const { PLATFORM_MIGRATIONS, PLATFORM_SCHEMA_VERSION: latest, migratePlatform } = await import('../src/index.ts');
    const storage = await createMemoryStorage();
    // Zustand einer Datenbank aus der Vorschau (nur Migration 1)
    await storage.transaction(async (tx) => {
      for (const s of PLATFORM_MIGRATIONS[0]!.sql.split(/;\s*\n/).map((x) => x.trim()).filter(Boolean)) await tx.run(s);
      await tx.run('PRAGMA user_version = 1');
      await tx.run("INSERT INTO _forge_workspace (id, name, created_at) VALUES ('wsp_alt0000001', 'Alt', '2026-11-28T00:00:00.000Z')");
      await tx.run("INSERT INTO _forge_journal (op_id, hlc, device_id, actor, tx_id, kind, payload) VALUES ('op1', '1764288000000-0000-dev_alt0000001', 'dev_alt0000001', 'user:local', 'tx1', 'record.insert', '{}')");
    });
    const r = unwrap(await migratePlatform(storage, { snapshot: true }));
    expect([r.from, r.to]).toEqual([1, latest]); // alle späteren Migrationen in einem Schritt
    expect(r.snapshot?.byteLength).toBeGreaterThan(0);
    const ws = unwrap(await openWorkspace(storage));
    expect(ws.id).toBe('wsp_alt0000001');
    const cols = await storage.transaction((tx) => tx.all<{ name: string }>("SELECT name FROM pragma_table_info('_forge_journal')"), 'read');
    expect(cols.map((c) => c.name)).toContain('client_op_id');
    const j = await storage.transaction((tx) => tx.all<{ op_id: string; client_op_id: string | null }>('SELECT op_id, client_op_id FROM _forge_journal'), 'read');
    expect(j).toEqual([{ op_id: 'op1', client_op_id: null }]);
    const draft = await storage.transaction((tx) => tx.all("SELECT name FROM sqlite_schema WHERE name = '_forge_app_draft'"), 'read');
    expect(draft.length).toBe(1);
    const tpl = await storage.transaction((tx) => tx.all("SELECT name FROM sqlite_schema WHERE name = '_forge_template'"), 'read');
    expect(tpl.length).toBe(1); // Migration 3 (Vorlagen)
  });
});
