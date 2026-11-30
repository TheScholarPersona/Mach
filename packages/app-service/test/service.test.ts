import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { ForgeService, type DomainEvent, type SessionService } from '../src/index.ts';

const example = (): AppDefinition => JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
const APP = 'app_4f8k2m9q1x';
const T = 'tbl_8k2m4q7x1p';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', km: 'fld_0q4w6e8r1t', aktiv: 'fld_8u0i2o4p6a', modell: 'fld_6h8j0k2l4z' };

async function setup(): Promise<{ svc: ForgeService; designer: SessionService; user: SessionService }> {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  unwrap(await designer.installApp(example()));
  return { svc, designer, user };
}
const create = (s: SessionService, values: Record<string, unknown>, clientOpId?: string) =>
  s.execute({ type: 'record.create', appId: APP, tableId: T, values: values as never, ...(clientOpId ? { clientOpId } : {}) });

describe('Commands', () => {
  it('prüft Pflichtfelder und Regeln, setzt Standardwerte', async () => {
    const { user } = await setup();
    const bad = await create(user, { [F.km]: -5 });
    expect(!bad.ok && bad.fieldIssues?.map((i) => `${i.fieldId}:${i.code}`).sort()).toEqual([`${F.hersteller}:record.required`, `${F.km}:value.min`, `${F.kz}:record.required`].sort());
    const okRes = await create(user, { [F.kz]: 'M-AB 1', [F.hersteller]: 'VW' });
    expect(okRes.ok && okRes.record?.values[F.km]).toBe(0); // Standardwert
    expect(okRes.ok && okRes.record?.values[F.aktiv]).toBe(true);
    const clear = await user.execute({ type: 'record.update', appId: APP, tableId: T, recordId: okRes.ok ? okRes.record!.id : '', patch: { [F.hersteller]: null }, expectedVersion: 1 });
    expect(!clear.ok && clear.fieldIssues?.[0]?.code).toBe('record.required');
  });

  it('ist idempotent über clientOpId – auch bei gleichzeitigen Aufrufen', async () => {
    const { user } = await setup();
    const values = { [F.kz]: 'M-AB 2', [F.hersteller]: 'VW' };
    const [a, b] = await Promise.all([create(user, values, 'op-1'), create(user, values, 'op-1')]);
    expect([a.ok, b.ok]).toEqual([true, true]);
    expect([a.ok && a.duplicate, b.ok && b.duplicate].sort()).toEqual([false, true]);
    const again = await create(user, values, 'op-1');
    expect(again.ok && again.duplicate).toBe(true);
    expect((await user.query(APP, { tableId: T })).total).toBe(1);
  });

  it('endgültiges Löschen braucht Bestätigung', async () => {
    const { user } = await setup();
    const r = await create(user, { [F.kz]: 'M-AB 3', [F.hersteller]: 'VW' });
    const id = r.ok ? r.record!.id : '';
    await user.execute({ type: 'record.delete', appId: APP, tableId: T, recordId: id });
    const noConfirm = await user.execute({ type: 'record.purge', appId: APP, tableId: T, recordId: id, confirm: 'nein' as never });
    expect(!noConfirm.ok && noConfirm.error.code).toBe('command.confirm');
    expect((await user.execute({ type: 'record.purge', appId: APP, tableId: T, recordId: id, confirm: 'purge' })).ok).toBe(true);
  });
});

describe('Ereignisse', () => {
  it('nach dem Commit, mit Akteur, Herkunft, Cursor und geänderten Feldern', async () => {
    const { svc, user } = await setup();
    const events: DomainEvent[] = [];
    svc.subscribe({ tableId: T }, (e) => events.push(e));
    svc.subscribe({}, () => {
      throw new Error('fehlerhafter Abonnent');
    });
    const r = await create(user, { [F.kz]: 'M-AB 4', [F.hersteller]: 'VW' });
    await user.execute({ type: 'record.update', appId: APP, tableId: T, recordId: r.ok ? r.record!.id : '', patch: { [F.modell]: 'Golf' }, expectedVersion: 1 });
    expect(events.map((e) => e.type)).toEqual(['record.created', 'record.updated']);
    expect(events[1]).toMatchObject({ eventVersion: 1, actor: 'user:local', origin: 'ui', changedFields: [F.modell] });
    expect(Number(events[1]!.cursor)).toBeGreaterThan(Number(events[0]!.cursor));
  });
});

describe('Rückgängig', () => {
  it('macht Anlegen und Ändern rückgängig, erkennt Konflikte und Doppelungen', async () => {
    const { user } = await setup();
    const c = await create(user, { [F.kz]: 'M-AB 5', [F.hersteller]: 'VW' });
    if (!c.ok) throw new Error('create');
    const u = await user.execute({ type: 'record.update', appId: APP, tableId: T, recordId: c.record!.id, patch: { [F.hersteller]: 'Audi' }, expectedVersion: 1 });
    if (!u.ok) throw new Error('update');

    const conflict = await user.undo(c.txId); // Anlegen rückgängig, obwohl danach geändert
    expect(!conflict.ok && conflict.error.code).toBe('undo.conflict');

    unwrap(await user.undo(u.txId));
    expect((await user.getRecord(APP, T, c.record!.id))?.values[F.hersteller]).toBe('VW');
    const twice = await user.undo(u.txId);
    expect(!twice.ok && twice.error.code).toBe('undo.already');

    const c2 = await create(user, { [F.kz]: 'M-AB 6', [F.hersteller]: 'VW' });
    unwrap(await user.undo(c2.ok ? c2.txId : ''));
    expect(await user.getRecord(APP, T, c2.ok ? c2.record!.id : '')).toBeNull(); // im Papierkorb
  });
});

describe('Rollen und Studio', () => {
  it('Runtime darf keine Struktur ändern', async () => {
    const { user } = await setup();
    const r = await user.saveDraft(APP, example());
    expect(!r.ok && r.error.code).toBe('auth.role');
    expect(!(await user.installApp(example())).ok).toBe(true);
    expect(!(await user.planPublish(APP)).ok).toBe(true);
  });

  it('Entwurf → Plan → Veröffentlichen; Entwurf verschwindet, Ereignis folgt; Altdaten ohne neues Pflichtfeld bleiben änderbar', async () => {
    const { svc, designer, user } = await setup();
    const rec = await create(user, { [F.kz]: 'M-AB 7', [F.hersteller]: 'VW' });
    const draft = example();
    draft.app.revision = 4;
    draft.tables[0]!.fields.push({ id: 'fld_neu0000001', key: 'farbe', label: 'Farbe', type: 'text', required: true, createdInRevision: 4 });
    draft.forms![0]!.layout.sections[0]!.items.push({ fieldId: 'fld_neu0000001' });
    const broken = structuredClone(draft);
    broken.tables[0]!.primaryFieldId = 'fld_xxxxxxxxxx';
    const rep = unwrap(await designer.saveDraft(APP, broken));
    expect(rep.valid).toBe(false); // unvollständige Entwürfe dürfen gespeichert werden
    unwrap(await designer.saveDraft(APP, draft));
    expect((await designer.listApps())[0]).toMatchObject({ revision: 3, hasDraft: true });

    const plan = unwrap(await designer.planPublish(APP));
    expect(plan.warnings.map((w) => w.code)).toEqual(['migration.required_empty']);
    const events: DomainEvent[] = [];
    svc.subscribe({ types: ['definition.published'] }, (e) => events.push(e));
    expect(unwrap(await designer.publish(APP, { expectedDefinitionHash: plan.definitionHash, confirmedSteps: [] })).revision).toBe(4);
    expect(events).toEqual([expect.objectContaining({ type: 'definition.published', appId: APP, revision: 4 })]);
    expect((await designer.listApps())[0]).toMatchObject({ revision: 4, hasDraft: false });

    // Altdatensatz ohne neues Pflichtfeld: andere Felder bleiben änderbar
    const upd = await user.execute({ type: 'record.update', appId: APP, tableId: T, recordId: rec.ok ? rec.record!.id : '', patch: { [F.modell]: 'Polo' }, expectedVersion: 1 });
    expect(upd.ok).toBe(true);
    const integrity = await designer.checkIntegrity();
    expect(integrity.ok).toBe(true);
    expect(integrity.apps[0]!.requiredEmpty).toEqual([{ tableId: T, fieldId: 'fld_neu0000001', label: 'Farbe', count: 1 }]);
    // Strukturänderungen sind nicht per Undo rücknehmbar
    const last = (await user.recentTransactions(5)).find((t) => t.kinds.includes('definition.publish'))!;
    const u = await designer.undo(last.txId);
    expect(!u.ok && u.error.code).toBe('undo.not_supported');
  });
});

describe('Backup über den Dienst', () => {
  it('Backup, Prüfung, Wiederherstellung (nur designer); Workspace ist danach weiter nutzbar', async () => {
    const { designer, user } = await setup();
    await create(user, { [F.kz]: 'M-AB 8', [F.hersteller]: 'VW' });
    const b = await user.createBackup();
    expect((await user.settings()).lastBackupAt).toBe(b.manifest.createdAt);
    await create(user, { [F.kz]: 'M-AB 9', [F.hersteller]: 'BMW' });
    const v = await user.verifyBackup(b.bytes);
    expect(v.ok).toBe(true);
    expect(!(await user.restoreVerified(v.sqlite!)).ok).toBe(true); // Runtime darf nicht
    const r = unwrap(await designer.restoreVerified(v.sqlite!));
    expect(r.preRestore.manifest.apps[0]!.tables[0]!.records).toBe(2);
    expect((await user.query(APP, { tableId: T })).total).toBe(1);
    expect((await create(user, { [F.kz]: 'M-AB 10', [F.hersteller]: 'Opel' })).ok).toBe(true);
  });
});

describe('Schnappschüsse (D11)', () => {
  it('vor jeder Veröffentlichung abgelegt, Aufbewahrung begrenzt, wiederherstellbar', async () => {
    const { MemorySnapshotStore } = await import('@forge/adapter-sqlite-wasm');
    const ws = unwrap(await openWorkspace(await createMemoryStorage()));
    const snapshots = new MemorySnapshotStore(2);
    const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000'), snapshots });
    const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    unwrap(await designer.installApp(example()));
    let def = example();
    for (let rev = 4; rev <= 6; rev++) {
      def = structuredClone(def);
      def.app.revision = rev;
      def.tables[0]!.fields[1]!.label = `Hersteller ${rev}`;
      unwrap(await designer.saveDraft(APP, def));
      const p = unwrap(await designer.planPublish(APP));
      unwrap(await designer.publish(APP, { expectedDefinitionHash: p.definitionHash, confirmedSteps: [] }));
    }
    const list = await designer.listSnapshots();
    expect(list.map((s) => s.reason)).toEqual(['Vor Veröffentlichung Revision 6 (sicher)', 'Vor Veröffentlichung Revision 5 (sicher)']);
    const migrations = await ws.storage.transaction((tx) => tx.all<{ snapshot_ref: string }>('SELECT snapshot_ref FROM _forge_schema_migration ORDER BY to_revision'), 'read');
    expect(migrations.map((m) => m.snapshot_ref).slice(1)).toEqual(list.map((s) => s.ref).reverse());

    // Stand vor Revision 6 (also Revision 5) wiederherstellen
    unwrap(await designer.restoreSnapshot(list[0]!.ref));
    expect((await designer.getDefinition(APP)).app.revision).toBe(5);
    const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
    expect(!(await user.restoreSnapshot(list[1]!.ref)).ok).toBe(true);
  });

  it('Plattform-Update legt vorher einen Schnappschuss ab', async () => {
    const { PLATFORM_MIGRATIONS, PLATFORM_SCHEMA_VERSION } = await import('@forge/data-engine');
    const storage = await createMemoryStorage();
    await storage.transaction(async (tx) => {
      for (const s of PLATFORM_MIGRATIONS[0]!.sql.split(/;\s*\n/).map((x) => x.trim()).filter(Boolean)) await tx.run(s);
      await tx.run('PRAGMA user_version = 1');
    });
    const seen: [number, number][] = [];
    unwrap(await openWorkspace(storage, { beforePlatformMigration: async (b, from, to) => void seen.push([from, to, b.byteLength > 0 ? 1 : 0] as never) }));
    expect(seen).toEqual([[1, PLATFORM_SCHEMA_VERSION, 1]]); // ein Schnappschuss vor allen ausstehenden Migrationen
  });
});

describe('Verknüpfungen (Stufe A)', () => {
  const H = 'tbl_1z3x5c7v9b';
  const HALTER_NAME = 'fld_7c9v1b3n5m';
  const REF = 'fld_2a4s6d8f0g';
  async function withRule(onDelete: 'restrict' | 'set_null' | 'cascade') {
    const ws = unwrap(await openWorkspace(await createMemoryStorage()));
    const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
    const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
    const def = example();
    def.relations![0]!.onDelete = onDelete;
    unwrap(await designer.installApp(def));
    const h = await user.execute({ type: 'record.create', appId: APP, tableId: H, values: { [HALTER_NAME]: 'Erika' } });
    const hid = h.ok ? h.record!.id : '';
    const v = await create(user, { [F.kz]: 'M-AB 11', [F.hersteller]: 'VW', [REF]: hid });
    return { user, hid, vid: v.ok ? v.record!.id : '', v };
  }

  it('speichert, löst Anzeigenamen auf und zeigt die Rückwärtsseite', async () => {
    const { user, hid, vid, v } = await withRule('restrict');
    expect(v.ok).toBe(true);
    expect(await user.lookupLabels(APP, H, [hid])).toEqual({ [hid]: 'Erika' });
    expect((await user.recordOptions(APP, H, 'eri')).map((o) => o.label)).toEqual(['Erika']);
    expect(await user.related(APP, 'rel_5g7h9j1k3l', hid)).toEqual({ tableId: T, records: [{ id: vid, label: 'M-AB 11' }] });
    const bad = await create(user, { [F.kz]: 'M-AB 12', [F.hersteller]: 'VW', [REF]: '01890000-0000-7000-8000-000000000000' });
    expect(!bad.ok && bad.error.code).toBe('record.reference_missing');
  });

  it('restrict blockiert das Löschen mit verständlicher Meldung', async () => {
    const { user, hid } = await withRule('restrict');
    const r = await user.execute({ type: 'record.delete', appId: APP, tableId: H, recordId: hid });
    expect(!r.ok && r.error.code).toBe('record.referenced');
    expect(!r.ok && r.error.message).toMatch(/1 Eintrag in „Fahrzeuge“/);
  });

  it('set_null leert Verweise, cascade löscht mit – beides per Rückgängig vollständig umkehrbar', async () => {
    const a = await withRule('set_null');
    const d1 = await a.user.execute({ type: 'record.delete', appId: APP, tableId: H, recordId: a.hid });
    expect(d1.ok).toBe(true);
    expect((await a.user.getRecord(APP, T, a.vid))?.values[REF]).toBeNull();
    unwrap(await a.user.undo(d1.ok ? d1.txId : ''));
    expect((await a.user.getRecord(APP, T, a.vid))?.values[REF]).toBe(a.hid);

    const b = await withRule('cascade');
    const d2 = await b.user.execute({ type: 'record.delete', appId: APP, tableId: H, recordId: b.hid });
    expect(d2.ok).toBe(true);
    expect(await b.user.getRecord(APP, T, b.vid)).toBeNull();
    unwrap(await b.user.undo(d2.ok ? d2.txId : ''));
    expect((await b.user.getRecord(APP, T, b.vid))?.values[REF]).toBe(b.hid);
    expect(await b.user.getRecord(APP, H, b.hid)).not.toBeNull();
  });

  it('Verweis auf Datensatz im Papierkorb wird abgelehnt', async () => {
    const { user } = await withRule('restrict');
    const h2 = await user.execute({ type: 'record.create', appId: APP, tableId: H, values: { [HALTER_NAME]: 'Max' } });
    const id2 = h2.ok ? h2.record!.id : '';
    await user.execute({ type: 'record.delete', appId: APP, tableId: H, recordId: id2 });
    const r = await create(user, { [F.kz]: 'M-AB 13', [F.hersteller]: 'VW', [REF]: id2 });
    expect(!r.ok && r.fieldIssues?.[0]?.fieldId).toBe(REF);
  });
});
