import { describe, expect, it } from 'vitest';
import { unwrap } from '@forge/foundation';
import { createApp, createRecord, deleteRecord, getRecord, inWriteTransaction, purgeRecord, requireTable, restoreRecord, updateRecord, type AppModel, type Workspace } from '../src/index.ts';
import { ACTOR, exampleDefinition, freshWorkspace } from './helpers.ts';

const F = { kennzeichen: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', kaufpreis: 'fld_7p1x5m8q2c', km: 'fld_0q4w6e8r1t', kraftstoff: 'fld_5t7y9u1i3o', formel: 'fld_4d6f8g0h2j', halter: 'fld_2a4s6d8f0g' };
const T = 'tbl_8k2m4q7x1p';

async function setup(): Promise<{ ws: Workspace; model: AppModel }> {
  const ws = await freshWorkspace();
  const { model } = unwrap(await createApp(ws, exampleDefinition(), { actor: ACTOR }));
  return { ws, model };
}
const journal = (ws: Workspace) => ws.storage.transaction((tx) => tx.all<{ kind: string; record_id: string | null; payload: string; actor: string; hlc: string }>('SELECT kind, record_id, payload, actor, hlc FROM _forge_journal ORDER BY seq'), 'read');

describe('Datensätze', () => {
  it('anlegen, ändern, löschen, wiederherstellen – jeweils mit Journal und steigender Version', async () => {
    const { ws, model } = await setup();
    const tm = requireTable(model, T);
    const created = unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => createRecord(tx, ctx, tm, { [F.kennzeichen]: 'M-AB 1234', [F.kaufpreis]: 2_499_900n, [F.kraftstoff]: 'opt_diesel0001' })));
    expect(created.version).toBe(1);
    expect(created.values[F.kaufpreis]).toBe(2_499_900n);
    expect(created.values['fld_6k8l0z2x4c']).toBe(created.createdAt); // Systemfeld „Erstellt am“

    const updated = unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => updateRecord(tx, ctx, tm, created.id, { [F.km]: 120_000, [F.kraftstoff]: 'opt_diesel0001' }, 1)));
    expect(updated.version).toBe(2);
    expect(updated.values[F.km]).toBe(120_000);

    unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => deleteRecord(tx, ctx, tm, created.id)));
    expect(await ws.storage.transaction((tx) => getRecord(tx, tm, created.id), 'read')).toBeNull();
    const restored = unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => restoreRecord(tx, ctx, tm, created.id)));
    expect(restored.deletedAt).toBeNull();
    expect(restored.version).toBe(4);

    const j = await journal(ws);
    expect(j.map((e) => e.kind)).toEqual(['definition.publish', 'record.insert', 'record.update', 'record.delete', 'record.restore']);
    expect(JSON.parse(j[1]!.payload).values[F.kaufpreis]).toBe('24999.00'); // exakter Dezimaltext im Journal
    expect(JSON.parse(j[2]!.payload)).toEqual({ values: { [F.km]: 120000 }, before: { [F.km]: null } }); // nur geänderte Felder
    expect(j.every((e, i) => i === 0 || e.hlc > j[i - 1]!.hlc)).toBe(true);
    expect(j.every((e) => e.actor === ACTOR)).toBe(true);
  });

  it('erkennt Versionskonflikte (optimistische Sperre)', async () => {
    const { ws, model } = await setup();
    const tm = requireTable(model, T);
    const r = unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => createRecord(tx, ctx, tm, { [F.kennzeichen]: 'A-B 1' })));
    unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => updateRecord(tx, ctx, tm, r.id, { [F.hersteller]: 'VW' }, 1)));
    const stale = await inWriteTransaction(ws, ACTOR, (tx, ctx) => updateRecord(tx, ctx, tm, r.id, { [F.hersteller]: 'BMW' }, 1));
    expect(!stale.ok && stale.error.code).toBe('record.version_conflict');
  });

  it('meldet Eindeutigkeitsverletzungen mit Feld und rollt vollständig zurück', async () => {
    const { ws, model } = await setup();
    const tm = requireTable(model, T);
    unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => createRecord(tx, ctx, tm, { [F.kennzeichen]: 'M-AB 1' })));
    const before = (await journal(ws)).length;
    const dup = await inWriteTransaction(ws, ACTOR, (tx, ctx) => createRecord(tx, ctx, tm, { [F.kennzeichen]: 'M-AB 1' }), tm);
    expect(!dup.ok && dup.error).toMatchObject({ code: 'record.unique', details: { fieldId: F.kennzeichen } });
    expect((await journal(ws)).length).toBe(before);
  });

  it('Eindeutigkeit gilt nur für lebende Datensätze', async () => {
    const { ws, model } = await setup();
    const tm = requireTable(model, T);
    const a = unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => createRecord(tx, ctx, tm, { [F.kennzeichen]: 'X-Y 9' })));
    unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => deleteRecord(tx, ctx, tm, a.id)));
    unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => createRecord(tx, ctx, tm, { [F.kennzeichen]: 'X-Y 9' })));
    const back = await inWriteTransaction(ws, ACTOR, (tx, ctx) => restoreRecord(tx, ctx, tm, a.id), tm);
    expect(!back.ok && back.error.code).toBe('record.unique');
  });

  it('lehnt nicht schreibbare und fremde Felder ab', async () => {
    const { ws, model } = await setup();
    const tm = requireTable(model, T);
    const f1 = await inWriteTransaction(ws, ACTOR, (tx, ctx) => createRecord(tx, ctx, tm, { [F.formel]: 1n }));
    expect(!f1.ok && f1.error.code).toBe('record.field_readonly');
    const f2 = await inWriteTransaction(ws, ACTOR, (tx, ctx) => createRecord(tx, ctx, tm, { fld_7c9v1b3n5m: 'Name aus anderer Tabelle' }));
    expect(!f2.ok && f2.error.code).toBe('record.field_unknown');
    const f3 = await inWriteTransaction(ws, ACTOR, (tx, ctx) => createRecord(tx, ctx, tm, { [F.kaufpreis]: 'kein bigint' as never }));
    expect(!f3.ok && f3.error.code).toBe('record.value_type');
  });

  it('endgültiges Löschen entfernt Werte aus Tabelle und Journal, behält den Tombstone', async () => {
    const { ws, model } = await setup();
    const tm = requireTable(model, T);
    const r = unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => createRecord(tx, ctx, tm, { [F.kennzeichen]: 'GEHEIM 1', [F.hersteller]: 'Privat' })));
    const notInTrash = await inWriteTransaction(ws, ACTOR, (tx, ctx) => purgeRecord(tx, ctx, tm, r.id));
    expect(!notInTrash.ok && notInTrash.error.code).toBe('record.not_in_trash');
    unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => deleteRecord(tx, ctx, tm, r.id)));
    unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => purgeRecord(tx, ctx, tm, r.id)));
    const tomb = await ws.storage.transaction((tx) => getRecord(tx, tm, r.id, { includeDeleted: true }), 'read');
    expect(tomb?.values[F.kennzeichen]).toBeNull();
    expect(tomb?.deletedAt).not.toBeNull();
    const all = JSON.stringify(await journal(ws));
    expect(all).not.toContain('GEHEIM');
    const again = await inWriteTransaction(ws, ACTOR, (tx, ctx) => restoreRecord(tx, ctx, tm, r.id));
    expect(!again.ok && again.error.code).toBe('record.not_in_trash');
  });

  it('lesbare View zeigt exakte Dezimalwerte und Auswahlbezeichnungen', async () => {
    const { ws, model } = await setup();
    const tm = requireTable(model, T);
    unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => createRecord(tx, ctx, tm, { [F.kennzeichen]: 'V-W 1', [F.kaufpreis]: -5n, [F.kraftstoff]: 'opt_elektro001' })));
    unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => createRecord(tx, ctx, tm, { [F.kennzeichen]: 'V-W 2', [F.kaufpreis]: 123_456_789n })));
    const rows = await ws.storage.transaction((tx) => tx.all('SELECT kennzeichen, kaufpreis, kraftstoff FROM v_fahrzeugverwaltung__fahrzeuge ORDER BY kennzeichen'), 'read');
    expect(rows).toEqual([
      { kennzeichen: 'V-W 1', kaufpreis: '-0.05', kraftstoff: 'Elektro' },
      { kennzeichen: 'V-W 2', kaufpreis: '1234567.89', kraftstoff: null },
    ]);
  });

  it('Referenz auf nicht existierenden Halter wird von SQLite abgelehnt', async () => {
    const { ws, model } = await setup();
    const tm = requireTable(model, T);
    // Referenzfelder sind ab 0.3 schreibbar; hier direkt per SQL geprüft, dass der Fremdschlüssel greift.
    const r = ws.storage.transaction((tx) => tx.run(`INSERT INTO ${tm.sqlName} (id, _created_at, _updated_at, _hlc, c_${F.halter}) VALUES ('x', 'a', 'a', 'h', 'gibt-es-nicht')`));
    await expect(r).rejects.toMatchObject({ codeName: 'SQLITE_CONSTRAINT_FOREIGNKEY' });
  });
});
