import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage, MemorySnapshotStore } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import { ForgeService } from '../src/index.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const HA = 'tbl_1z3x5c7v9b';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', halter: 'fld_2a4s6d8f0g', name: 'fld_7c9v1b3n5m' };
const def = () => JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));

async function setup() {
  const storage = await createMemoryStorage();
  const ws = unwrap(await openWorkspace(storage));
  const snapshots = new MemorySnapshotStore(5);
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000'), snapshots });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  unwrap(await designer.installApp(def()));
  return { storage, snapshots, designer, user };
}

describe('App löschen (Stufe A2)', () => {
  it('nur Designer und nur mit dem Namen als Bestätigung; danach ist alles der App entfernt, Verweise bereinigt, Schnappschuss vorhanden', async () => {
    const { storage, snapshots, designer, user } = await setup();
    // Daten mit Verknüpfung (Fremdschlüssel zwischen den Tabellen der App)
    const h = await user.execute({ type: 'record.create', appId: APP, tableId: HA, values: { [F.name]: 'Erika' } as never });
    await user.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: 'B-DE 1', [F.hersteller]: 'VW', [F.halter]: h.ok ? h.record!.id : null } as never });
    // Verweise aus anderen Bereichen: HTML-App mit Freigabe, REST-API-Freigabe, Verbindung
    const html = unwrap(await designer.importHtmlApp({ bytes: new TextEncoder().encode('<!doctype html><title>T</title><p>x</p>') }));
    unwrap(await designer.setHtmlGrants(html.id, [{ appId: APP, tableId: FZ, mode: 'read' }]));
    unwrap(await designer.setRestApiSettings({ url: 'http://localhost:8787', token: 'x'.repeat(20), enabled: false, grants: [{ appId: APP, tableId: FZ, mode: 'write' }] }));
    unwrap(await designer.saveConnection({ name: 'C', method: 'GET', url: 'http://localhost:1/x', headers: [], path: '', target: { appId: APP, tableId: FZ }, mapping: [], mode: 'add', match: 'id' }));

    expect((await user.deleteApp(APP, { confirmName: 'Fahrzeugverwaltung' })).ok).toBe(false);
    const wrong = await designer.deleteApp(APP, { confirmName: 'fahrzeug' });
    expect(!wrong.ok && wrong.error.code).toBe('command.confirm');
    const r = unwrap(await designer.deleteApp(APP, { confirmName: 'Fahrzeugverwaltung' }));
    expect([r.key, r.tables, r.records, r.snapshot !== null]).toEqual(['fahrzeugverwaltung', 2, 2, true]);
    expect(await designer.listApps()).toEqual([]);

    // Keine Tabelle, kein View, kein Suchindex und kein Journal-Eintrag der App mehr; nur der Löschvermerk
    const left = await storage.transaction(async (tx) => ({
      objects: (await tx.all<{ name: string }>("SELECT name FROM sqlite_schema WHERE name LIKE '%8k2m4q7x1p%' OR name LIKE '%1z3x5c7v9b%' OR name LIKE 'v_fahrzeugverwaltung%'")).map((x) => x.name),
      journal: Number((await tx.all<{ n: number }>('SELECT count(*) AS n FROM _forge_journal WHERE app_id = ?', [APP]))[0]!.n),
      vermerk: (await tx.all<{ payload: string }>("SELECT payload FROM _forge_journal WHERE kind = 'app.delete'")).map((x) => JSON.parse(x.payload) as { name: string }),
      revisions: Number((await tx.all<{ n: number }>('SELECT count(*) AS n FROM _forge_app_revision'))[0]!.n),
    }), 'read');
    expect(left).toEqual({ objects: [], journal: 0, vermerk: [{ appId: APP, key: 'fahrzeugverwaltung', name: 'Fahrzeugverwaltung', tables: 2, records: 2 }], revisions: 0 });
    expect((await designer.listHtmlApps())[0]!.grants).toEqual([]);
    expect((await designer.restApiSettings()).grants).toEqual([]);
    expect(await designer.listConnections()).toEqual([]);
    expect((await designer.checkIntegrity()).ok).toBe(true);
    // Dieselbe App lässt sich wieder installieren (Key und IDs frei); der Schnappschuss liegt bereit
    unwrap(await designer.installApp(def()));
    expect((await designer.listApps()).map((a) => a.name)).toEqual(['Fahrzeugverwaltung']);
    expect((await snapshots.list()).map((s) => s.reason)).toContain('Vor dem Löschen der App „Fahrzeugverwaltung“');
    // Rückgängig über das Journal ist nicht vorgesehen
    const tx = (await user.recentTransactions(50)).find((t) => t.kinds.includes('app.delete'))!;
    const undo = await user.undo(tx.txId);
    expect(!undo.ok && undo.error.code).toBe('undo.not_supported');
  }, 30_000);

  it('Schnappschuss vor dem Löschen stellt die App mit ihren Daten wieder her', async () => {
    const { designer, user } = await setup();
    await user.execute({ type: 'record.create', appId: APP, tableId: HA, values: { [F.name]: 'Max' } as never });
    const r = unwrap(await designer.deleteApp(APP, { confirmName: 'Fahrzeugverwaltung' }));
    unwrap(await designer.restoreSnapshot(r.snapshot!));
    expect((await designer.listApps()).map((a) => a.name)).toEqual(['Fahrzeugverwaltung']);
    expect((await user.query(APP, { tableId: HA })).records.map((x) => x.values[F.name])).toEqual(['Max']);
  }, 30_000);
});
