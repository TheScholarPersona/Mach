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

  it('öffnet keine Datenbank einer neueren FORGE-Version', async () => {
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
