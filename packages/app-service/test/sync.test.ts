import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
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
