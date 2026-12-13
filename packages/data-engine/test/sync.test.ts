import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import type { AppDefinition } from '@forge/definition';
import {
  applyMigration,
  applyRemoteOps,
  collectOutgoing,
  createApp,
  createRecord,
  deleteApp,
  deleteRecord,
  getRecord,
  inWriteTransaction,
  listSyncConflicts,
  loadActiveApp,
  markSynced,
  openWorkspace,
  planMigration,
  purgeRecord,
  requireTable,
  resolveSyncConflict,
  syncCounts,
  updateRecord,
  type SyncOp,
  type Workspace,
} from '../src/index.ts';
import { ACTOR, exampleDefinition } from './helpers.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const HALTER = 'tbl_1z3x5c7v9b';
const F = { kennzeichen: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', km: 'fld_0q4w6e8r1t', halter: 'fld_2a4s6d8f0g', name: 'fld_7c9v1b3n5m' };

/** Gemeinsame, steuerbare Uhr: jede Abfrage eine Millisekunde später – damit sind die HLC-Reihenfolgen eindeutig. */
function testClock() {
  let t = Date.UTC(2026, 11, 1, 9, 0, 0);
  return { nowMs: () => (t += 1) };
}

async function device(clock: { nowMs(): number }): Promise<Workspace> {
  return unwrap(await openWorkspace(await createMemoryStorage(), { clock }));
}

/** Simulierter Server: alles, was hochgeladen wurde, in Reihenfolge – Pull liefert ab einer Position. */
class FakeServer {
  readonly log: SyncOp[] = [];
  readonly cursors = new Map<Workspace, number>();
  async push(ws: Workspace): Promise<number> {
    const out = await collectOutgoing(ws, 10_000);
    for (const op of out.ops) if (!this.log.some((o) => o.opId === op.opId)) this.log.push(op);
    await markSynced(ws, out.ops.map((o) => o.opId));
    return out.ops.length;
  }
  async pull(ws: Workspace, transform: (e: { seq: number; op: SyncOp }[]) => { seq: number; op: SyncOp }[] = (e) => e) {
    const from = this.cursors.get(ws) ?? 0;
    const entries = this.log.slice(from).map((op, i) => ({ seq: from + i + 1, op: structuredClone(op) }));
    this.cursors.set(ws, this.log.length);
    return applyRemoteOps(ws, transform(entries));
  }
  async sync(ws: Workspace) {
    await this.push(ws);
    return this.pull(ws);
  }
}

const tableOf = async (ws: Workspace, tableId = FZ) => requireTable(unwrap(await loadActiveApp(ws, APP)), tableId);
const read = async (ws: Workspace, id: string, tableId = FZ) => {
  const tm = await tableOf(ws, tableId);
  return ws.storage.transaction((tx) => getRecord(tx, tm, id, { includeDeleted: true }), 'read');
};

async function twoDevices() {
  const clock = testClock();
  const a = await device(clock);
  const b = await device(clock);
  const server = new FakeServer();
  unwrap(await createApp(a, exampleDefinition(), { actor: ACTOR }));
  const tm = await tableOf(a);
  const rec = unwrap(await inWriteTransaction(a, ACTOR, (tx, ctx) => createRecord(tx, ctx, tm, { [F.kennzeichen]: 'HH-SY 1', [F.hersteller]: 'Sync', [F.km]: 10 })));
  await server.sync(a);
  await server.sync(b);
  return { a, b, server, clock, id: rec.id };
}

const update = async (ws: Workspace, id: string, patch: Record<string, unknown>) => {
  const tm = await tableOf(ws);
  const cur = (await read(ws, id))!;
  return unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => updateRecord(tx, ctx, tm, id, patch as never, cur.version)));
};

describe('Synchronisation (ADR-0082)', () => {
  it('überträgt App und Einträge mit derselben ID; übernommene Einträge werden nicht erneut hochgeladen, Doppeltes wird erkannt', async () => {
    const { a, b, server, id } = await twoDevices();
    const onB = await read(b, id);
    expect(onB?.values[F.kennzeichen]).toBe('HH-SY 1');
    expect(onB?.values[F.km]).toBe(10);
    // Journal von B: Herkunftsgerät und op_id bleiben erhalten, alles als synchronisiert markiert
    const jb = await b.storage.transaction((tx) => tx.all<{ op_id: string; device_id: string; synced_at: string | null }>('SELECT op_id, device_id, synced_at FROM _forge_journal ORDER BY seq'), 'read');
    expect(jb.map((r) => r.op_id)).toEqual(server.log.map((o) => o.opId));
    expect(jb.every((r) => r.device_id === a.deviceId && r.synced_at)).toBe(true);
    expect((await collectOutgoing(b)).ops).toHaveLength(0);
    expect((await syncCounts(b)).outgoing).toBe(0);
    // Erneut anwenden: nur Duplikate
    const again = await applyRemoteOps(b, server.log.map((op, i) => ({ seq: i + 1, op })));
    expect(again.duplicates).toBe(server.log.length);
    expect(again.applied).toBe(0);
    // Das andere Gerät ist bekannt
    const devices = await b.storage.transaction((tx) => tx.all<{ id: string; is_local: number }>('SELECT id, is_local FROM _forge_device ORDER BY is_local'), 'read');
    expect(devices).toEqual([{ id: a.deviceId, is_local: 0 }, { id: b.deviceId, is_local: 1 }]);
  });

  it('feldweise: unterschiedliche Felder werden zusammengeführt; gleiches Feld – neuerer HLC gewinnt, der unterlegene Wert wird als Konflikt protokolliert', async () => {
    const { a, b, server, id } = await twoDevices();
    await update(a, id, { [F.hersteller]: 'Von A', [F.km]: 100 });
    await update(b, id, { [F.km]: 200 }); // später → gewinnt
    await server.sync(a);
    const sb = await server.sync(b);
    await server.sync(a);
    for (const ws of [a, b]) {
      const r = (await read(ws, id))!;
      expect(r.values[F.hersteller]).toBe('Von A');
      expect(r.values[F.km]).toBe(200);
    }
    expect(sb.conflicts).toBe(1);
    const ca = await listSyncConflicts(a);
    const cb = await listSyncConflicts(b);
    expect(ca).toHaveLength(1);
    expect(cb).toHaveLength(1);
    for (const c of [...ca, ...cb]) expect(c).toMatchObject({ kind: 'field', fieldId: F.km, kept: 200, lost: 100, lostDevice: a.deviceId, recordId: id });
    // Konflikt als gesehen markieren
    expect(await resolveSyncConflict(a, ca[0]!.id)).toBe(true);
    expect(await listSyncConflicts(a)).toHaveLength(0);
    expect(await resolveSyncConflict(a, ca[0]!.id)).toBe(false);
  });

  it('nacheinander statt gleichzeitig: kein Konflikt', async () => {
    const { a, b, server, id } = await twoDevices();
    await update(a, id, { [F.km]: 100 });
    await server.sync(a);
    await server.sync(b);
    await update(b, id, { [F.km]: 200 });
    await server.sync(b);
    await server.sync(a);
    expect((await read(a, id))!.values[F.km]).toBe(200);
    expect(await listSyncConflicts(a)).toHaveLength(0);
    expect(await listSyncConflicts(b)).toHaveLength(0);
  });

  it('Löschen gewinnt gegen gleichzeitiges Ändern; Wiederherstellen danach überträgt sich', async () => {
    const { a, b, server, id } = await twoDevices();
    const tmA = await tableOf(a);
    unwrap(await inWriteTransaction(a, ACTOR, (tx, ctx) => deleteRecord(tx, ctx, tmA, id)));
    await update(b, id, { [F.km]: 300 });
    await server.sync(a);
    await server.sync(b);
    await server.sync(a);
    for (const ws of [a, b]) {
      const r = (await read(ws, id))!;
      expect(r.deletedAt).not.toBeNull();
      expect(r.values[F.km]).toBe(300);
    }
    const tmB = await tableOf(b);
    const { restoreRecord } = await import('../src/index.ts');
    unwrap(await inWriteTransaction(b, ACTOR, (tx, ctx) => restoreRecord(tx, ctx, tmB, id)));
    await server.sync(b);
    await server.sync(a);
    expect((await read(a, id))!.deletedAt).toBeNull();
  });

  it('Verknüpfung auf einen noch nicht empfangenen Eintrag wird zurückgestellt und danach angewendet', async () => {
    const { a, b, server } = await twoDevices();
    const tH = await tableOf(a, HALTER);
    const tF = await tableOf(a);
    const h = unwrap(await inWriteTransaction(a, ACTOR, (tx, ctx) => createRecord(tx, ctx, tH, { [F.name]: 'Erika' })));
    const f = unwrap(await inWriteTransaction(a, ACTOR, (tx, ctx) => createRecord(tx, ctx, tF, { [F.kennzeichen]: 'HH-SY 2', [F.hersteller]: 'X', [F.halter]: h.id })));
    await server.push(a);
    // Erst nur den Fahrzeug-Eintrag liefern: der Halter fehlt noch
    const first = await server.pull(b, (e) => e.filter((x) => x.op.recordId === f.id));
    expect(first.pending).toBe(1);
    expect((await syncCounts(b)).pendingReasons).toEqual({ 'record.reference': 1 });
    expect(await read(b, f.id)).toBeNull();
    // Jetzt den Rest (Server-Cursor zurücksetzen): der zurückgestellte Eintrag folgt automatisch
    server.cursors.set(b, server.log.length - 2);
    const second = await server.pull(b);
    expect(second.pending).toBe(0);
    expect((await read(b, f.id))!.values[F.halter]).toBe(h.id);
  });

  it('neue Revision einer App wird übernommen; Daten der neuen Felder warten, bis die Revision da ist', async () => {
    const { a, b, server, id } = await twoDevices();
    const draft: AppDefinition = structuredClone(exampleDefinition());
    draft.app.revision += 1;
    draft.tables[0]!.fields.push({ id: 'fld_sync000001', key: 'farbe', label: 'Farbe', type: 'text' } as never);
    const p = unwrap(await planMigration(a, APP, draft));
    unwrap(await applyMigration(a, APP, draft, { actor: ACTOR, confirmedSteps: p.plan.steps.map((s) => s.id), expectedDefinitionHash: p.plan.definitionHash }));
    await update(a, id, { fld_sync000001: 'Blau' });
    await server.push(a);
    // Reihenfolge vertauschen: Datenänderung vor der Definition
    const res = await server.pull(b, (e) => [...e].reverse());
    expect(res.pending).toBe(0);
    expect(res.definitionApps).toEqual([APP]);
    expect((await read(b, id))!.values.fld_sync000001).toBe('Blau');
    const [rev] = await b.storage.transaction((tx) => tx.all<{ active_revision: number }>('SELECT active_revision FROM _forge_app WHERE id = ?', [APP]), 'read');
    expect(rev!.active_revision).toBe(draft.app.revision);
  });

  it('gleichzeitig auf zwei Geräten geänderte Definition: kein automatisches Zusammenführen, Konflikt „definition_fork“', async () => {
    const { a, b, server } = await twoDevices();
    for (const [ws, fid] of [[a, 'fld_forka00001'], [b, 'fld_forkb00001']] as const) {
      const draft: AppDefinition = structuredClone(exampleDefinition());
      draft.app.revision += 1;
      draft.tables[0]!.fields.push({ id: fid, key: fid.slice(4), label: fid, type: 'text' } as never);
      const p = unwrap(await planMigration(ws, APP, draft));
      unwrap(await applyMigration(ws, APP, draft, { actor: ACTOR, confirmedSteps: p.plan.steps.map((s) => s.id), expectedDefinitionHash: p.plan.definitionHash }));
    }
    await server.sync(a);
    await server.sync(b);
    const cb = await listSyncConflicts(b);
    expect(cb.map((c) => c.kind)).toEqual(['definition_fork']);
  });

  it('endgültiges Löschen entfernt die Werte auch auf dem anderen Gerät', async () => {
    const { a, b, server, id } = await twoDevices();
    const tm = await tableOf(a);
    unwrap(await inWriteTransaction(a, ACTOR, (tx, ctx) => deleteRecord(tx, ctx, tm, id)));
    unwrap(await inWriteTransaction(a, ACTOR, (tx, ctx) => purgeRecord(tx, ctx, tm, id)));
    await server.sync(a);
    await server.sync(b);
    const r = (await read(b, id))!;
    expect(r.values[F.kennzeichen]).toBeNull();
    const payloads = await b.storage.transaction((tx) => tx.all<{ payload: string }>("SELECT payload FROM _forge_journal WHERE record_id = ? AND kind IN ('record.insert','record.update')", [id]), 'read');
    expect(payloads.every((p) => p.payload === '{"purged":true}')).toBe(true);
    expect(JSON.stringify(server.log.filter((o) => o.recordId === id && o.kind === 'record.purge'))).not.toContain('HH-SY 1');
  });

  it('App-Löschung wird übertragen; spätere Operationen für die App werden verworfen', async () => {
    const { a, b, server, id } = await twoDevices();
    await update(b, id, { [F.km]: 999 });
    unwrap(await inWriteTransaction(a, ACTOR, (tx, ctx) => deleteApp(tx, ctx, APP)));
    await server.sync(a);
    const res = await server.sync(b);
    expect(res.deletedApps).toEqual([APP]);
    const [app] = await b.storage.transaction((tx) => tx.all('SELECT id FROM _forge_app WHERE id = ?', [APP]), 'read');
    expect(app).toBeUndefined();
    const ra = await server.sync(a);
    expect(ra.pending).toBe(0);
  });
});
