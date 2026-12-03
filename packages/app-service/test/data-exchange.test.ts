import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import { ForgeService } from '../src/index.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const HA = 'tbl_1z3x5c7v9b';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', preis: 'fld_7p1x5m8q2c', kraft: 'fld_5t7y9u1i3o', halter: 'fld_2a4s6d8f0g', name: 'fld_7c9v1b3n5m' };

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  unwrap(await designer.installApp(JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'))));
  const add = async (tableId: string, values: Record<string, unknown>) => {
    const r = await user.execute({ type: 'record.create', appId: APP, tableId, values: values as never });
    if (!r.ok) throw new Error(r.error.message);
    return r.record!;
  };
  return { designer, user, add };
}
const kraftId = () => JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8')).tables[0].fields.find((f: { id: string }) => f.id === F.kraft).options.choices.find((c: { label: string }) => c.label === 'Diesel').id as string;

/** „Erstellt am“ setzt das System beim Anlegen – im Rundlauf nicht vergleichbar. */
const withoutSystem = (tables: { records: { values: Record<string, unknown> }[] }[]) =>
  tables.map((t) => ({ ...t, records: t.records.map((r) => ({ ...r, values: Object.fromEntries(Object.entries(r.values).filter(([k]) => k !== 'erstellt')) })) }));

describe('JSON-Export und -Import (Stufe E5)', () => {
  it('Export: ganze App, Tabelle oder Ansicht – Werte nach Schlüssel, Auswahl als Bezeichnung, Beträge exakt; Rundlauf in einen leeren Arbeitsbereich mit gleichen IDs', async () => {
    const a = await setup();
    const h = await a.add(HA, { [F.name]: 'Erika' });
    await a.add(FZ, { [F.kz]: 'B-EX 1', [F.hersteller]: 'VW', [F.preis]: 1_234_550n, [F.kraft]: kraftId(), [F.halter]: h.id });
    await a.add(FZ, { [F.kz]: 'B-EX 2', [F.hersteller]: 'Kia' });
    const all = JSON.parse((await a.user.exportData(APP)).text);
    expect([all.format, all.formatVersion, all.app.key, all.tables.map((t: { key: string }) => t.key)]).toEqual(['forge.data', 1, 'fahrzeugverwaltung', ['fahrzeuge', 'halter']]);
    expect(all.tables[0].records[0].values).toMatchObject({ kennzeichen: 'B-EX 1', kaufpreis: '12345.50', kraftstoff: 'Diesel', halter: h.id });
    const view = await a.user.exportData(APP, { query: { tableId: FZ, where: { op: 'eq', field: F.hersteller, value: 'Kia' } } });
    expect(view.fileName).toMatch(/^fahrzeugverwaltung-fahrzeuge-\d{4}-\d{2}-\d{2}\.forgedata\.json$/);
    expect(JSON.parse(view.text).tables[0].records.map((r: { values: { kennzeichen: string } }) => r.values.kennzeichen)).toEqual(['B-EX 2']);
    // In einen leeren Arbeitsbereich: gleiche IDs, Verknüpfung bleibt
    const b = await setup();
    const r = unwrap(await b.user.importData(APP, all, { mode: 'add' }));
    expect(r.tables.flatMap((t) => t.errors)).toEqual([]);
    expect(r.executed).toBe(true);
    expect(r.tables.map((t) => [t.name, t.create])).toEqual([['Fahrzeuge', 2], ['Halter', 1]]);
    const again = JSON.parse((await b.user.exportData(APP)).text);
    expect(withoutSystem(again.tables)).toEqual(withoutSystem(all.tables));
  }, 30_000);

  it('Upsert über ein Feld: Vorschau zählt neu/geändert/unverändert, Ausführung in einer Transaktion, Rückgängig als Ganzes', async () => {
    const a = await setup();
    await a.add(FZ, { [F.kz]: 'M-A 1', [F.hersteller]: 'VW' });
    await a.add(FZ, { [F.kz]: 'M-B 2', [F.hersteller]: 'Opel' });
    const rows = [{ kennzeichen: 'M-A 1', hersteller: 'VW' }, { kennzeichen: 'M-B 2', hersteller: 'Opel', kraftstoff: 'diesel' }, { kennzeichen: 'M-C 3', hersteller: 'Kia', kaufpreis: '9.999,50' }];
    const preview = unwrap(await a.user.importData(APP, rows, { mode: 'upsert', target: 'fahrzeuge', match: { fahrzeuge: 'kennzeichen' }, dryRun: true }));
    expect(preview.executed).toBe(false);
    expect(preview.tables[0]).toMatchObject({ create: 1, update: 1, unchanged: 1, remove: 0, errors: [] });
    expect((await a.user.query(APP, { tableId: FZ })).total).toBe(2);
    const done = unwrap(await a.user.importData(APP, rows, { mode: 'upsert', target: 'fahrzeuge', match: { fahrzeuge: 'kennzeichen' } }));
    expect(done.executed).toBe(true);
    const after = await a.user.query(APP, { tableId: FZ, orderBy: [{ fieldId: F.kz, dir: 'asc' }] });
    expect(after.records.map((r) => [r.values[F.kz], r.values[F.kraft] !== null, r.values[F.preis]])).toEqual([['M-A 1', false, null], ['M-B 2', true, null], ['M-C 3', false, 999_950n]]);
    unwrap(await a.user.undo(done.txId!));
    expect((await a.user.query(APP, { tableId: FZ })).records.map((r) => [r.values[F.kz], r.values[F.kraft]])).toEqual([['M-A 1', null], ['M-B 2', null]]);
  }, 30_000);

  it('Abgleich: fehlende Einträge gehen nur nach Bestätigung in den Papierkorb; Fehler mit Zeilennummer verhindern jede Änderung', async () => {
    const a = await setup();
    await a.add(FZ, { [F.kz]: 'S-A 1', [F.hersteller]: 'VW' });
    await a.add(FZ, { [F.kz]: 'S-B 2', [F.hersteller]: 'Opel' });
    const rows = [{ kennzeichen: 'S-A 1', hersteller: 'VW' }];
    const opts = { mode: 'sync' as const, target: 'fahrzeuge', match: { fahrzeuge: 'kennzeichen' } };
    expect(unwrap(await a.user.importData(APP, rows, { ...opts, dryRun: true })).tables[0]).toMatchObject({ remove: 1, removeSample: ['S-B 2'], unchanged: 1 });
    const unconfirmed = await a.user.importData(APP, rows, opts);
    expect(!unconfirmed.ok && unconfirmed.error.code).toBe('command.confirm');
    unwrap(await a.user.importData(APP, rows, { ...opts, confirmRemove: true }));
    expect((await a.user.query(APP, { tableId: FZ })).records.map((r) => r.values[F.kz])).toEqual(['S-A 1']);
    expect((await a.user.query(APP, { tableId: FZ, scope: 'trash' })).records.map((r) => r.values[F.kz])).toEqual(['S-B 2']);
    // Fehler: unbekanntes Feld, falsche Auswahl, Pflichtfeld fehlt, Dublette in der Datei → nichts wird ausgeführt
    const bad = [{ kennzeichen: 'X-A 1', hersteller: 'A', farbe: 'rot' }, { kennzeichen: 'X-B 2', hersteller: 'A', kraftstoff: 'Wasserstoff' }, { kennzeichen: 'X-C 3' }, { kennzeichen: 'S-A 1', hersteller: 'VW' }, { kennzeichen: 'S-A 1', hersteller: 'VW' }];
    const r = unwrap(await a.user.importData(APP, bad, { mode: 'upsert', target: 'fahrzeuge', match: { fahrzeuge: 'kennzeichen' } }));
    expect(r.executed).toBe(false);
    expect(r.tables[0]!.errors.map((e) => e.row)).toEqual([1, 2, 3, 5]);
    expect((await a.user.query(APP, { tableId: FZ })).total).toBe(1);
    // Falsches Format, unbekannte Tabelle, Liste ohne Ziel
    for (const [input, o, code] of [[{ format: 'anderes' }, {}, 'import.format'], [{ format: 'forge.data', formatVersion: 1, tables: [{ key: 'gibtsnicht', records: [] }] }, {}, 'import.table'], [[{ a: 1 }], {}, 'import.table']] as const) {
      const x = await a.user.importData(APP, input, { mode: 'add', ...o });
      expect(!x.ok && x.error.code).toBe(code);
    }
  }, 30_000);

  it('Eigenschaft: Export und Import in einen leeren Arbeitsbereich ergeben denselben Export', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.record({ kz: fc.tuple(fc.constantFrom('B', 'M', 'HH', 'KÖN'), fc.constantFrom('A', 'XY', 'Q'), fc.integer({ min: 1, max: 9999 })).map(([a, b, n]) => `${a}-${b} ${n}`), cents: fc.option(fc.bigInt({ min: 0n, max: 10n ** 12n })), diesel: fc.boolean() }), { maxLength: 6 }),
        async (rows) => {
          const a = await setup();
          const seen = new Set<string>();
          for (const r of rows) {
            if (seen.has(r.kz)) continue;
            seen.add(r.kz);
            await a.add(FZ, { [F.kz]: r.kz, [F.hersteller]: 'X', ...(r.cents !== null ? { [F.preis]: r.cents } : {}), ...(r.diesel ? { [F.kraft]: kraftId() } : {}) });
          }
          const file = JSON.parse((await a.user.exportData(APP)).text);
          const b = await setup();
          unwrap(await b.user.importData(APP, file, { mode: 'sync', confirmRemove: true }));
          return JSON.stringify(withoutSystem(JSON.parse((await b.user.exportData(APP)).text).tables)) === JSON.stringify(withoutSystem(file.tables));
        },
      ),
      { numRuns: 8 },
    );
  }, 120_000);
});

