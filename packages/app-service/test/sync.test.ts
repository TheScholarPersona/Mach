import { afterEach, describe, expect, it } from 'vitest';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { MemoryBlobStore, createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import type { HttpPort } from '@forge/ports';
// Der echte Sync-Server (Node, ohne Abhängigkeiten) – Ende-zu-Ende über HTTP
import { createSyncServer } from '../../../tools/forge-sync/sync-server.mjs';
import { base64ToBytes, ForgeService, type SessionService } from '../src/index.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', km: 'fld_0q4w6e8r1t', fotos: 'fld_fotos000001' };
const TOKEN = 'sync-service-token-0123456789';

const servers: Server[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function startServer(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'cuong-sync-svc-'));
  dirs.push(dir);
  const server = createSyncServer({ token: TOKEN, dataDir: dir });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

const http: HttpPort = {
  async request(req) {
    const res = await fetch(req.url, { method: req.method, headers: req.headers, ...(req.body !== undefined ? { body: req.body } : {}) });
    return { status: res.status, contentType: res.headers.get('content-type') ?? '', text: await res.text() };
  },
};

function definition(): AppDefinition {
  const d: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
  d.tables[0]!.fields.push({ id: F.fotos, key: 'fotos', label: 'Fotos', type: 'image', options: { maxFiles: 3 } } as never);
  return d;
}

async function deviceOn(url: string, clock: { nowMs(): number }) {
  const ws = unwrap(await openWorkspace(await createMemoryStorage(), { clock }));
  const blobs = new MemoryBlobStore();
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', blobs, http, openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  unwrap(await designer.setNetworkAllow([url]));
  return { svc, designer, user: svc.session({ actor: 'user:local', role: 'user', origin: 'ui' }), blobs };
}

const create = (u: SessionService, values: Record<string, unknown>) => u.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: 'HH-S 1', [F.hersteller]: 'VW', ...values } as never });

describe('Synchronisation über den Sync-Server (ADR-0082)', () => {
  it('zwei Geräte: App, Einträge und Bilder kommen an; übernommene Änderungen lösen keine Automationen aus und werden nicht zurückgesendet', async () => {
    const url = await startServer();
    let t = Date.UTC(2026, 11, 1, 9);
    const clock = { nowMs: () => (t += 1) };
    const a = await deviceOn(url, clock);
    const b = await deviceOn(url, clock);
    unwrap(await a.designer.installApp(definition()));

    // Einstellungen: Adresse muss freigegeben sein, Raum nur a–z/0–9/-, Schlüssel nötig
    expect((await a.designer.setSyncSettings({ url: 'http://elsewhere:1', space: 'familie', token: TOKEN, enabled: true })).ok).toBe(false);
    const badSpace = await a.designer.setSyncSettings({ url, space: 'Familie Groß', token: TOKEN, enabled: true });
    expect(!badSpace.ok && badSpace.error.code).toBe('sync.space');
    expect((await a.user.setSyncSettings({ url, space: 'familie', token: TOKEN, enabled: true })).ok).toBe(false); // nur Designer
    const sa = unwrap(await a.designer.setSyncSettings({ url, space: 'familie', token: TOKEN, enabled: true }));
    expect(sa).toMatchObject({ url, space: 'familie', enabled: true, hasToken: true, runsAutomations: true });
    expect(JSON.stringify(sa)).not.toContain(TOKEN);
    // B hat noch keine Apps: tritt bei, zeitgesteuerte Automationen bleiben auf A
    const sb = unwrap(await b.designer.setSyncSettings({ url, space: 'familie', token: TOKEN, enabled: true }));
    expect(sb.runsAutomations).toBe(false);
    expect(await b.user.runDueAutomations()).toEqual([]);

    const photo = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const ref = unwrap(await a.user.putFile(photo, 'image/png', 'auto.png'));
    const created = await create(a.user, { [F.km]: 5, [F.fotos]: [ref] });
    if (!created.ok) throw new Error(created.error.message);
    const id = created.record!.id;
    const pushA = unwrap(await a.user.syncNow());
    expect(pushA.pushed).toBe(2);
    expect(pushA.blobsUp).toBe(1);

    const origins: string[] = [];
    b.svc.subscribe({}, (e) => origins.push(e.origin));
    const pullB = unwrap(await b.user.syncNow());
    expect(pullB).toMatchObject({ pushed: 0, pulled: 2, applied: 2, blobsDown: 1, conflicts: 0 });
    expect(origins.length).toBeGreaterThan(0);
    expect(origins.every((o) => o === 'sync')).toBe(true);
    const got = (await b.user.getRecord(APP, FZ, id))!;
    expect(got.values[F.km]).toBe(5);
    expect(await b.user.getFile((got.values[F.fotos] as string[])[0]!.slice(0, 64))).toEqual(photo);
    // nichts zurückzusenden
    expect((await b.designer.syncSettings()).counts.outgoing).toBe(0);

    // Gleichzeitige Änderung desselben Felds: der spätere gewinnt, beide Geräte sehen den Konflikt
    expect((await a.user.execute({ type: 'record.update', appId: APP, tableId: FZ, recordId: id, patch: { [F.km]: 100 } as never, expectedVersion: got.version })).ok).toBe(true);
    expect((await b.user.execute({ type: 'record.update', appId: APP, tableId: FZ, recordId: id, patch: { [F.km]: 200 } as never, expectedVersion: got.version })).ok).toBe(true);
    unwrap(await a.user.syncNow());
    unwrap(await b.user.syncNow());
    unwrap(await a.user.syncNow());
    for (const d of [a, b]) expect((await d.user.getRecord(APP, FZ, id))!.values[F.km]).toBe(200);
    const conflicts = await a.user.syncConflicts();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ kind: 'field', kept: 200, lost: 100, appName: 'Fahrzeugverwaltung', tableName: 'Fahrzeuge', fieldLabel: 'Kilometerstand' });
    unwrap(await a.user.resolveSyncConflict(conflicts[0]!.id));
    expect(await a.user.syncConflicts()).toHaveLength(0);
    expect((await a.user.resolveSyncConflict(conflicts[0]!.id)).ok).toBe(false);
  });

  it('„Diesen Wert übernehmen“: der überschriebene Wert kommt als neue Änderung zurück, auf alle Geräte, rückgängig machbar (ADR-0083)', async () => {
    const url = await startServer();
    let t = Date.UTC(2026, 11, 2, 9);
    const clock = { nowMs: () => (t += 1) };
    const a = await deviceOn(url, clock);
    const b = await deviceOn(url, clock);
    unwrap(await a.designer.installApp(definition()));
    for (const d of [a, b]) unwrap(await d.designer.setSyncSettings({ url, space: 'familie', token: TOKEN, enabled: true }));
    const created = await create(a.user, { [F.km]: 1 });
    if (!created.ok) throw new Error(created.error.message);
    const id = created.record!.id;
    unwrap(await a.user.syncNow());
    unwrap(await b.user.syncNow());
    const v = (await a.user.getRecord(APP, FZ, id))!.version;
    expect((await a.user.execute({ type: 'record.update', appId: APP, tableId: FZ, recordId: id, patch: { [F.km]: 100 } as never, expectedVersion: v })).ok).toBe(true);
    expect((await b.user.execute({ type: 'record.update', appId: APP, tableId: FZ, recordId: id, patch: { [F.km]: 200 } as never, expectedVersion: v })).ok).toBe(true);
    unwrap(await a.user.syncNow());
    unwrap(await b.user.syncNow());
    unwrap(await a.user.syncNow());
    const [c] = await a.user.syncConflicts();
    expect(c).toMatchObject({ kind: 'field', kept: 200, lost: 100 });

    const onB = (await b.user.syncConflicts()).map((x) => x.id); // B hat den Zusammenstoß ebenfalls gesehen
    const adopted = unwrap(await a.user.adoptSyncConflict(c!.id));
    expect((await a.user.getRecord(APP, FZ, id))!.values[F.km]).toBe(100);
    expect(await a.user.syncConflicts()).toHaveLength(0);
    const twice = await a.user.adoptSyncConflict(c!.id);
    expect(!twice.ok && twice.error.code).toBe('sync.conflict_missing');
    // als gewöhnliche Änderung hochgeladen und auf B übernommen – ohne neuen Konflikt
    expect(unwrap(await a.user.syncNow()).pushed).toBe(1);
    unwrap(await b.user.syncNow());
    expect((await b.user.getRecord(APP, FZ, id))!.values[F.km]).toBe(100);
    expect((await b.user.syncConflicts()).map((x) => x.id)).toEqual(onB); // kein neuer Konflikt
    // rückgängig machbar wie jede Änderung
    unwrap(await a.user.undo(adopted.txId));
    expect((await a.user.getRecord(APP, FZ, id))!.values[F.km]).toBe(200);
  });

  it('Rückgängig bleibt möglich, wenn der Abgleich nur eine ältere Änderung an einem anderen Feld nachreicht; eine neuere sperrt es (ADR-0116)', async () => {
    const url = await startServer();
    let t = Date.UTC(2026, 11, 2, 9);
    const clock = { nowMs: () => (t += 1) };
    const a = await deviceOn(url, clock);
    const b = await deviceOn(url, clock);
    unwrap(await a.designer.installApp(definition()));
    for (const d of [a, b]) unwrap(await d.designer.setSyncSettings({ url, space: 'familie', token: TOKEN, enabled: true }));
    const created = await create(a.user, { [F.km]: 1 });
    if (!created.ok) throw new Error(created.error.message);
    const id = created.record!.id;
    const both = async () => {
      for (const d of [a, b, a]) unwrap(await d.user.syncNow());
    };
    const change = async (d: typeof a, patch: Record<string, unknown>) => {
      const r = await d.user.execute({ type: 'record.update', appId: APP, tableId: FZ, recordId: id, patch: patch as never, expectedVersion: (await d.user.getRecord(APP, FZ, id))!.version });
      if (!r.ok) throw new Error(r.error.message);
      return r.txId;
    };
    await both();

    await change(b, { [F.hersteller]: 'Opel' }); // älter, kommt aber erst nach der Änderung auf A an
    const km = await change(a, { [F.km]: 100 });
    await both();
    expect((await a.user.getRecord(APP, FZ, id))!.values).toMatchObject({ [F.km]: 100, [F.hersteller]: 'Opel' });
    unwrap(await a.user.undo(km));
    expect((await a.user.getRecord(APP, FZ, id))!.values).toMatchObject({ [F.km]: 1, [F.hersteller]: 'Opel' });

    const again = await change(a, { [F.km]: 200 });
    await both();
    await change(b, { [F.hersteller]: 'Ford' });
    await both();
    const conflict = await a.user.undo(again);
    expect(!conflict.ok && conflict.error.code).toBe('undo.conflict');
  });

  it('Backup zurückspielen auf einem synchronisierten Gerät: nichts doppelt, nichts verloren, danach nichts mehr offen (ADR-0083)', async () => {
    const url = await startServer();
    let t = Date.UTC(2026, 11, 3, 9);
    const clock = { nowMs: () => (t += 1) };
    const a = await deviceOn(url, clock);
    const b = await deviceOn(url, clock);
    unwrap(await a.designer.installApp(definition()));
    for (const d of [a, b]) unwrap(await d.designer.setSyncSettings({ url, space: 'familie', token: TOKEN, enabled: true }));
    const ids: string[] = [];
    const add = async (d: typeof a, kz: string) => {
      const r = await create(d.user, { [F.kz]: kz });
      if (!r.ok) throw new Error(r.error.message);
      ids.push(r.record!.id);
      return r.record!;
    };
    await add(a, 'HH-A 1');
    // noch nicht hochgeladen, aber im Backup: wird nach dem Zurückspielen genau einmal gesendet
    unwrap(await a.user.syncNow());
    const unsynced = await add(a, 'HH-A 2');
    const backup = await a.designer.createBackup();
    unwrap(await a.user.syncNow());
    // nach dem Backup: eigene Änderung auf A und eine von B – beide liegen auf dem Server
    await add(a, 'HH-A 3');
    const r1 = (await a.user.getRecord(APP, FZ, ids[0]!))!;
    expect((await a.user.execute({ type: 'record.update', appId: APP, tableId: FZ, recordId: r1.id, patch: { [F.km]: 42 } as never, expectedVersion: r1.version })).ok).toBe(true);
    unwrap(await a.user.syncNow());
    unwrap(await b.user.syncNow());
    await add(b, 'HH-B 1');
    unwrap(await b.user.syncNow());

    const v = await a.designer.verifyBackup(backup.bytes);
    expect(v.ok).toBe(true);
    unwrap(await a.designer.restoreVerified(v.sqlite!, v.blobs));
    expect(await a.user.getRecord(APP, FZ, ids[2]!)).toBeNull(); // Stand des Backups
    // HH-A 2 war beim Backup noch nicht hochgeladen: zählt wieder als offen, der Server erkennt es als schon vorhanden
    expect((await a.designer.syncSettings()).counts.outgoing).toBe(1);
    const again = unwrap(await a.user.syncNow());
    expect(again.conflicts).toBe(0);
    expect((await a.designer.syncSettings()).counts).toMatchObject({ outgoing: 0, pending: 0, conflicts: 0 });

    // Alles, was seit dem Backup auf dem Server liegt, ist wieder da – auf beiden Geräten derselbe Stand
    unwrap(await b.user.syncNow());
    for (const d of [a, b]) {
      const rows = await Promise.all(ids.map((id) => d.user.getRecord(APP, FZ, id)));
      expect(rows.map((r) => r?.values[F.kz])).toEqual(['HH-A 1', 'HH-A 2', 'HH-A 3', 'HH-B 1']);
      expect(rows[0]!.values[F.km]).toBe(42);
    }
    expect(unsynced.id).toBe(ids[1]);
    // der Server hat keine Doppel: jede Operation genau einmal
    const pulled = JSON.parse((await http.request({ method: 'GET', url: `${url}/sync/v1/familie/pull?since=0&limit=1000`, headers: { authorization: `Bearer ${TOKEN}` } })).text) as { ops: { op: { opId: string } }[] };
    const opIds = pulled.ops.map((o) => o.op.opId);
    expect(new Set(opIds).size).toBe(opIds.length);
    // spätere Änderungen auf A gewinnen weiter gegen ältere (Uhr nach dem Zurückspielen nicht zurückgefallen)
    const r3 = (await a.user.getRecord(APP, FZ, ids[2]!))!;
    expect((await a.user.execute({ type: 'record.update', appId: APP, tableId: FZ, recordId: r3.id, patch: { [F.km]: 7 } as never, expectedVersion: r3.version })).ok).toBe(true);
    unwrap(await a.user.syncNow());
    unwrap(await b.user.syncNow());
    expect((await b.user.getRecord(APP, FZ, ids[2]!))!.values[F.km]).toBe(7);
  });

  it('Datenordner des Servers aus einem älteren Backup zurückgespielt: Geräte erkennen es, laden alles erneut hoch, nichts geht verloren (ADR-0083)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuong-sync-svc-'));
    const saved = mkdtempSync(join(tmpdir(), 'cuong-sync-svc-backup-'));
    dirs.push(dir, saved);
    let server = createSyncServer({ token: TOKEN, dataDir: dir });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as { port: number }).port;
    const url = `http://127.0.0.1:${port}`;
    let t = Date.UTC(2026, 11, 4, 9);
    const clock = { nowMs: () => (t += 1) };
    const a = await deviceOn(url, clock);
    const b = await deviceOn(url, clock);
    unwrap(await a.designer.installApp(definition()));
    for (const d of [a, b]) unwrap(await d.designer.setSyncSettings({ url, space: 'familie', token: TOKEN, enabled: true }));
    const ids: string[] = [];
    const add = async (d: typeof a, kz: string) => {
      const r = await create(d.user, { [F.kz]: kz });
      if (!r.ok) throw new Error(r.error.message);
      ids.push(r.record!.id);
    };
    await add(a, 'HH-A 1');
    unwrap(await a.user.syncNow());
    unwrap(await b.user.syncNow());
    cpSync(dir, saved, { recursive: true }); // Sicherung des Datenordners
    await add(a, 'HH-A 2'); // nur A und der Server kennen sie – mit der Sicherung des Servers geht sie dort verloren
    unwrap(await a.user.syncNow());

    // Server anhalten, Datenordner durch die ältere Sicherung ersetzen, neu starten (gleiche Adresse)
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    rmSync(dir, { recursive: true, force: true });
    cpSync(saved, dir, { recursive: true });
    server = createSyncServer({ token: TOKEN, dataDir: dir });
    servers.push(server);
    await new Promise<void>((r) => server.listen(port, '127.0.0.1', () => r()));
    await fetch(`${url}/_status`).catch(() => undefined); // alte Keep-alive-Verbindung des Test-Clients verwerfen

    // B hatte nur bis zum Stand der Sicherung abgeholt: für B passt alles. B lädt hoch – an A's Position steht danach eine andere Operation
    await add(b, 'HH-B 1');
    expect(unwrap(await b.user.syncNow()).serverRecovered).toBeUndefined();
    await add(a, 'HH-A 3');
    expect(unwrap(await a.user.syncNow()).serverRecovered).toBe(true);
    unwrap(await b.user.syncNow());
    for (const d of [a, b]) {
      const rows = await Promise.all(ids.map((id) => d.user.getRecord(APP, FZ, id)));
      expect(rows.map((r) => r?.values[F.kz])).toEqual(['HH-A 1', 'HH-A 2', 'HH-B 1', 'HH-A 3']);
      expect((await d.designer.syncSettings()).counts).toMatchObject({ outgoing: 0, pending: 0, conflicts: 0 });
      expect(await d.user.syncConflicts()).toHaveLength(0);
    }
    const pulled = JSON.parse((await http.request({ method: 'GET', url: `${url}/sync/v1/familie/pull?since=0&limit=1000`, headers: { authorization: `Bearer ${TOKEN}` } })).text) as { ops: { op: { opId: string } }[] };
    const opIds = pulled.ops.map((o) => o.op.opId);
    expect(new Set(opIds).size).toBe(opIds.length);
    // danach wieder normaler Betrieb ohne erneutes Hochladen
    const quiet = unwrap(await a.user.syncNow());
    expect(quiet.serverRecovered).toBeUndefined();
    expect(quiet.pushed).toBe(0);
  });

  it('Datenbank aus Datei als neue Datenbank öffnen: eigene Geräte-ID, Synchronisation aus (ADR-0083)', async () => {
    const url = await startServer();
    const a = await deviceOn(url, { nowMs: () => Date.now() });
    unwrap(await a.designer.setSyncSettings({ url, space: 'familie', token: TOKEN, enabled: true }));
    const backup = await a.designer.createBackup();
    const v = await a.designer.verifyBackup(backup.bytes);
    const copy = await a.designer.prepareDatabaseCopy(v.sqlite!);
    expect(copy.syncDetached).toBe(true);
    const ws = unwrap(await openWorkspace(await createMemoryStorage(), {}));
    await ws.storage.restore(copy.bytes);
    const reopened = unwrap(await openWorkspace(ws.storage, {}));
    expect(reopened.deviceId).not.toBe((await a.designer.syncSettings()).deviceId);
    const other = new ForgeService(reopened, { forgeVersion: '0.0.0', http, openTempStorage: () => createMemoryStorage('wsp_tmp0000000') }).session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    const s = await other.syncSettings();
    expect(s).toMatchObject({ url, space: 'familie', enabled: false, hasToken: true });
    expect((await other.syncNow()).ok).toBe(false);
    // ohne eingerichteten Sync bleibt nur die Geräte-ID neu
    const plain = await deviceOn(url, { nowMs: () => Date.now() });
    const pv = await plain.designer.verifyBackup((await plain.designer.createBackup()).bytes);
    expect((await plain.designer.prepareDatabaseCopy(pv.sqlite!)).syncDetached).toBe(false);
  });

  it('falscher Schlüssel: verständlicher Fehler, als letzter Fehler gemerkt; ausgeschaltet: sync.off', async () => {
    const url = await startServer();
    const a = await deviceOn(url, { nowMs: () => Date.now() });
    expect((await a.user.syncNow()).ok).toBe(false);
    unwrap(await a.designer.setSyncSettings({ url, space: 'familie', token: 'falscher-schluessel-123', enabled: true }));
    const r = await a.user.syncNow();
    expect(!r.ok && r.error.code).toBe('sync.unauthorized');
    expect((await a.designer.syncSettings()).lastError).toContain('Zugangsschlüssel');
  });

  it('Base64 dekodieren (Gegenstück zur Kodierung beim Hochladen)', () => {
    expect(base64ToBytes('SGFsbG8=')).toEqual(new TextEncoder().encode('Hallo'));
    expect(base64ToBytes('SGFsbA==')).toEqual(new TextEncoder().encode('Hall'));
    expect(base64ToBytes('SGFs')).toEqual(new TextEncoder().encode('Hal'));
    expect(base64ToBytes('nicht base64!')).toBeNull();
  });
});
