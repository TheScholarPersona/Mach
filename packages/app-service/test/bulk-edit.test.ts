import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { journalOfTx, openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { ForgeService, MAX_BULK } from '../src/index.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const HA = 'tbl_1z3x5c7v9b';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', modell: 'fld_6h8j0k2l4z', preis: 'fld_7p1x5m8q2c', kraft: 'fld_5t7y9u1i3o', halter: 'fld_2a4s6d8f0g', formel: 'fld_4d6f8g0h2j', name: 'fld_7c9v1b3n5m' };

async function setup(n = 4) {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  unwrap(await designer.installApp(JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8')) as AppDefinition));
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = await user.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: `M-B ${i + 1}`, [F.hersteller]: i === 0 ? 'Kia' : 'VW', [F.preis]: BigInt(1000 * (i + 1)) } as never });
    if (!r.ok) throw new Error(r.error.message);
    ids.push(r.record!.id);
  }
  const values = async () => (await user.query(APP, { tableId: FZ, scope: 'all', orderBy: [{ fieldId: F.kz, dir: 'asc' }] })).records.map((r) => [r.values[F.kz], r.values[F.hersteller], r.values[F.preis], r.deletedAt !== null]);
  return { ws, user, ids, values };
}

describe('Mehrfachbearbeitung (Stufe M1)', () => {
  it('Feld setzen: Vorschau zählt Änderungen und Unveränderte, dann eine Transaktion, als Ganzes rückgängig', async () => {
    const { ws, user, ids, values } = await setup();
    const before = await values();
    const preview = unwrap(await user.bulkEdit(APP, FZ, ids, { kind: 'set', fieldId: F.hersteller, value: 'Kia' }, { dryRun: true }));
    expect(preview).toMatchObject({ executed: false, total: 4, change: 3, unchanged: 1, skipped: 0, errors: [] });
    expect(preview.sample).toEqual(['M-B 2', 'M-B 3', 'M-B 4']);
    expect(await values()).toEqual(before); // Vorschau ändert nichts
    const done = unwrap(await user.bulkEdit(APP, FZ, ids, { kind: 'set', fieldId: F.hersteller, value: 'Kia' }));
    expect(done.executed).toBe(true);
    expect((await values()).map((v) => v[1])).toEqual(['Kia', 'Kia', 'Kia', 'Kia']);
    const journal = await ws.storage.transaction((tx) => journalOfTx(tx, done.txId!), 'read');
    expect(journal.map((e) => e.kind)).toEqual(['record.update', 'record.update', 'record.update']);
    unwrap(await user.undo(done.txId!));
    expect(await values()).toEqual(before);
  });

  it('Feld leeren und exakte Beträge setzen; Auswahl über die Option', async () => {
    const { user, ids } = await setup(2);
    unwrap(await user.bulkEdit(APP, FZ, ids, { kind: 'set', fieldId: F.preis, value: 1_999_999n }));
    unwrap(await user.bulkEdit(APP, FZ, ids, { kind: 'set', fieldId: F.kraft, value: 'opt_diesel0001' }));
    unwrap(await user.bulkEdit(APP, FZ, ids, { kind: 'set', fieldId: F.modell, value: null }));
    const recs = (await user.query(APP, { tableId: FZ })).records;
    expect(recs.map((r) => [r.values[F.preis], r.values[F.kraft], r.values[F.modell] ?? null])).toEqual([[1_999_999n, 'opt_diesel0001', null], [1_999_999n, 'opt_diesel0001', null]]);
  });

  it('lehnt ab: Pflichtfeld leeren, eindeutiges Feld für mehrere, Formelfeld, unbekanntes Feld, ungültiger Wert, leere oder zu große Auswahl', async () => {
    const { user, ids, values } = await setup(3);
    const before = await values();
    const code = async (p: ReturnType<typeof user.bulkEdit>) => {
      const r = await p;
      return r.ok ? 'ok' : r.error.code;
    };
    expect(await code(user.bulkEdit(APP, FZ, ids, { kind: 'set', fieldId: F.hersteller, value: null }))).toBe('bulk.invalid');
    expect(await code(user.bulkEdit(APP, FZ, ids, { kind: 'set', fieldId: F.kz, value: 'M-X 1' }))).toBe('bulk.unique');
    expect(await code(user.bulkEdit(APP, FZ, ids.slice(0, 1), { kind: 'set', fieldId: F.kz, value: 'M-X 1' }))).toBe('ok'); // ein Eintrag darf
    expect(await code(user.bulkEdit(APP, FZ, ids, { kind: 'set', fieldId: F.formel, value: 1n }))).toBe('bulk.invalid');
    expect(await code(user.bulkEdit(APP, FZ, ids, { kind: 'set', fieldId: 'fld_gibtsnicht0', value: 'x' }))).toBe('bulk.field');
    expect(await code(user.bulkEdit(APP, FZ, ids, { kind: 'set', fieldId: F.preis, value: -5n }))).toBe('bulk.invalid');
    expect(await code(user.bulkEdit(APP, FZ, [], { kind: 'trash' }))).toBe('bulk.empty');
    expect(await code(user.bulkEdit(APP, FZ, Array.from({ length: MAX_BULK + 1 }, (_, i) => `id${i}`), { kind: 'trash' }))).toBe('bulk.too_many');
    expect((await values()).slice(0, 2)).toEqual(before.slice(1)); // „M-X 1“ sortiert jetzt ans Ende, die übrigen sind unverändert
  });

  it('Papierkorb und Wiederherstellen: Passendes wird geändert, Übriges übersprungen; Löschregel „verhindern“ gilt', async () => {
    const { user, ids, values } = await setup(3);
    const created = await user.execute({ type: 'record.create', appId: APP, tableId: HA, values: { [F.name]: 'Erika' } as never });
    if (!created.ok) throw new Error(created.error.message);
    const halter = created;
    await user.execute({ type: 'record.update', appId: APP, tableId: FZ, recordId: ids[0]!, patch: { [F.halter]: halter.record!.id } as never, expectedVersion: 1 });
    // Halter wird noch verwendet → Fehler in der Vorschau, nichts geschieht
    const blocked = unwrap(await user.bulkEdit(APP, HA, [halter.record!.id], { kind: 'trash' }));
    expect(blocked.executed).toBe(false);
    expect(blocked.errors[0]?.message).toMatch(/wird noch von 1 Eintrag in „Fahrzeuge“ verwendet/);

    const t1 = unwrap(await user.bulkEdit(APP, FZ, ids.slice(0, 2), { kind: 'trash' }));
    expect([t1.executed, t1.change]).toEqual([true, 2]);
    const t2 = unwrap(await user.bulkEdit(APP, FZ, ids, { kind: 'trash' }, { dryRun: true }));
    expect([t2.change, t2.skipped]).toEqual([1, 2]);
    // Jetzt verweist kein lebender Eintrag mehr auf den Halter
    expect(unwrap(await user.bulkEdit(APP, HA, [halter.record!.id], { kind: 'trash' })).executed).toBe(true);

    const r = unwrap(await user.bulkEdit(APP, FZ, ids, { kind: 'restore' }));
    expect([r.change, r.skipped]).toEqual([2, 1]);
    expect((await values()).map((v) => v[3])).toEqual([false, false, false]);
    unwrap(await user.undo(r.txId!));
    expect((await values()).map((v) => v[3])).toEqual([true, true, false]);
  });

  it('Eigenschaft: Setzen und Rückgängig stellen jede Auswahl exakt wieder her', async () => {
    const { user, ids, values } = await setup(5);
    const before = await values();
    await fc.assert(
      fc.asyncProperty(fc.subarray(ids, { minLength: 1 }), fc.constantFrom('Kia', 'VW', 'Opel'), async (sel, value) => {
        const r = unwrap(await user.bulkEdit(APP, FZ, sel, { kind: 'set', fieldId: F.hersteller, value }));
        const after = await values();
        for (const [i, row] of after.entries()) expect(row[1]).toBe(sel.includes(ids[i]!) ? value : before[i]![1]);
        if (r.txId) unwrap(await user.undo(r.txId));
        expect(await values()).toEqual(before);
      }),
      { numRuns: 25 },
    );
  });
});
