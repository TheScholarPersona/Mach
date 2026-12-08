import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { unzipSync, zipSync, strFromU8 } from 'fflate';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { createApp, createRecord, deleteRecord, inWriteTransaction, openWorkspace, requireTable, runQuery, type Workspace } from '@forge/data-engine';
import { createBackup, toCsv, verifyBackup } from '../src/index.ts';

const def = () => JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
const T = 'tbl_8k2m4q7x1p';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', preis: 'fld_7p1x5m8q2c', kraftstoff: 'fld_5t7y9u1i3o' };
const opts = { openTempStorage: () => createMemoryStorage('wsp_temp000000') };

async function populated(): Promise<{ ws: Workspace; ids: string[] }> {
  const ws = unwrap(await openWorkspace(await createMemoryStorage(), { name: 'Privat' }));
  const { model } = unwrap(await createApp(ws, def(), { actor: 'user:local' }));
  const tm = requireTable(model, T);
  const ids: string[] = [];
  for (const [kz, h, p] of [['M-AB 1', 'VW', 2_499_990n], ['M-AB 2', '=HYPERLINK("http://böse")', -5n], ['M-AB 3', 'Ünïcødé 😀', 2n ** 60n]] as const) {
    ids.push(unwrap(await inWriteTransaction(ws, 'user:local', (tx, ctx) => createRecord(tx, ctx, tm, { [F.kz]: kz, [F.hersteller]: h, [F.preis]: p, [F.kraftstoff]: 'opt_diesel0001' }))).id);
  }
  unwrap(await inWriteTransaction(ws, 'user:local', (tx, ctx) => deleteRecord(tx, ctx, tm, ids[2]!)));
  return { ws, ids };
}

describe('Backup', () => {
  it('enthält Manifest, SQLite, JSON-Export und README mit Prüfsummen', async () => {
    const { ws } = await populated();
    const b = await createBackup(ws, { forgeVersion: '0.0.0' });
    expect(b.fileName).toMatch(/^forge-privat-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.forgebackup$/);
    const files = unzipSync(b.bytes);
    expect(Object.keys(files).sort()).toEqual([
      'README.txt', 'export/apps/fahrzeugverwaltung/data/fahrzeuge.ndjson', 'export/apps/fahrzeugverwaltung/data/halter.ndjson',
      'export/apps/fahrzeugverwaltung/definition.json', 'export/apps/fahrzeugverwaltung/revisions/3.json', 'export/workspace.json', 'manifest.json', 'workspace.sqlite',
    ]);
    expect(b.manifest.apps[0]!.tables).toEqual([
      { id: T, key: 'fahrzeuge', name: 'Fahrzeuge', records: 3 },
      { id: 'tbl_1z3x5c7v9b', key: 'halter', name: 'Halter', records: 0 },
    ]);
    const lines = strFromU8(files['export/apps/fahrzeugverwaltung/data/fahrzeuge.ndjson']!).trim().split('\n').map((l) => JSON.parse(l));
    const third = lines.find((l) => l.values.kennzeichen === 'M-AB 3');
    expect(third.values.kaufpreis).toBe('11529215046068469.76'); // 2^60 Cent exakt als Text
    expect(third.deletedAt).not.toBeNull(); // Papierkorb wird mitgesichert
  });

  it('Prüfung besteht und Wiederherstellung ergibt identische Daten', async () => {
    const { ws } = await populated();
    const b = await createBackup(ws, { forgeVersion: '0.0.0' });
    const v = await verifyBackup(b.bytes, opts);
    expect(v.errors).toEqual([]);
    expect(v.ok).toBe(true);
    expect(v.summary?.apps[0]?.tables[0]).toEqual({ name: 'Fahrzeuge', records: 3 });

    const target = await createMemoryStorage('wsp_target00000');
    await target.restore(v.sqlite!);
    const ws2 = unwrap(await openWorkspace(target));
    expect([ws2.id, ws2.name]).toEqual([ws.id, 'Privat']);
    const model = (await import('@forge/data-engine')).buildAppModel(def());
    const tm = requireTable(model, T);
    const q = (w: Workspace) => w.storage.transaction((tx) => runQuery(tx, tm, { tableId: T, scope: 'all' }), 'read');
    expect((await q(ws2)).records).toEqual((await q(ws)).records);
    // Ein Backup des wiederhergestellten Stands hat dieselben Datei-Prüfsummen (außer Zeitstempeln im Manifest).
    const b2 = await createBackup(ws2, { forgeVersion: '0.0.0' });
    expect(b2.manifest.files['export/apps/fahrzeugverwaltung/data/fahrzeuge.ndjson']).toEqual(b.manifest.files['export/apps/fahrzeugverwaltung/data/fahrzeuge.ndjson']);
  });

  it('erkennt beschädigte, veränderte und fremde Dateien', async () => {
    const { ws } = await populated();
    const b = await createBackup(ws, { forgeVersion: '0.0.0' });
    expect((await verifyBackup(b.bytes.slice(0, b.bytes.length / 2), opts)).errors[0]).toMatch(/kein lesbares Backup/);
    expect((await verifyBackup(new TextEncoder().encode('hallo'), opts)).ok).toBe(false);
    const files = unzipSync(b.bytes);
    files['export/apps/fahrzeugverwaltung/data/fahrzeuge.ndjson'] = new TextEncoder().encode('{"manipuliert":true}\n');
    const tampered = await verifyBackup(zipSync(files), opts);
    expect(tampered.ok).toBe(false);
    expect(tampered.errors).toContain('Prüfsumme falsch (beschädigt oder verändert): export/apps/fahrzeugverwaltung/data/fahrzeuge.ndjson');
    const noManifest = { ...unzipSync(b.bytes) };
    delete noManifest['manifest.json'];
    expect((await verifyBackup(zipSync(noManifest), opts)).errors[0]).toMatch(/manifest.json fehlt/);
    const future = unzipSync(b.bytes);
    future['manifest.json'] = new TextEncoder().encode(JSON.stringify({ ...JSON.parse(strFromU8(future['manifest.json']!)), formatVersion: 99 }));
    expect((await verifyBackup(zipSync(future), opts)).errors[0]).toMatch(/neuer als diese CUONG-OS-Version/);
  });

  it('erkennt eine beschädigte SQLite-Datei auch bei passender Prüfsumme', async () => {
    const { ws } = await populated();
    const b = await createBackup(ws, { forgeVersion: '0.0.0' });
    const files = unzipSync(b.bytes);
    const db = files['workspace.sqlite']!.slice();
    db.fill(0xff, 4096, 8192); // zweite Seite zerstören
    files['workspace.sqlite'] = db;
    const m = JSON.parse(strFromU8(files['manifest.json']!));
    const { sha256Bytes } = await import('../src/index.ts');
    m.files['workspace.sqlite'] = { sha256: sha256Bytes(db), size: db.byteLength };
    files['manifest.json'] = new TextEncoder().encode(JSON.stringify(m));
    const v = await verifyBackup(zipSync(files), opts);
    expect(v.ok).toBe(false);
    expect(v.errors[0]).toMatch(/^SQLite-Datei nicht lesbar/);
    expect(v.sqlite).toBeUndefined(); // nichts zum Wiederherstellen freigegeben
  });
});

describe('CSV-Export', () => {
  it('Semikolon, deutsche Werte, BOM und Schutz vor Formel-Injektion', async () => {
    const { ws } = await populated();
    const model = (await import('@forge/data-engine')).buildAppModel(def());
    const tm = requireTable(model, T);
    const { records } = await ws.storage.transaction((tx) => runQuery(tx, tm, { tableId: T, orderBy: [{ fieldId: F.kz, dir: 'asc' }] }), 'read');
    const csv = toCsv(tm, records, { locale: 'de-DE' });
    expect(csv.startsWith('﻿Kennzeichen;Hersteller;Modell;Kaufpreis;')).toBe(true);
    const [, row1, row2] = csv.split('\r\n');
    expect(row1).toContain('M-AB 1;VW;;24.999,90 €;');
    expect(row2).toContain(`"'=HYPERLINK(""http://böse"")"`);
    expect(row2).toContain(';-0,05 €;'); // negative Zahl bleibt eine Zahl
    expect(row1).toContain(';Diesel;');
  });

  it('maskiert auch Werte, die schon mit \' vor einem Formelzeichen beginnen', async () => {
    const { ws } = await populated();
    const model = (await import('@forge/data-engine')).buildAppModel(def());
    const tm = requireTable(model, T);
    const { records } = await ws.storage.transaction((tx) => runQuery(tx, tm, { tableId: T, orderBy: [{ fieldId: F.kz, dir: 'asc' }] }), 'read');
    const r = { ...records[0]!, values: { ...records[0]!.values, [F.hersteller]: "'@!" } };
    expect(toCsv(tm, [r], { locale: 'de-DE' }).split('\r\n')[1]).toContain(";''@!;");
  });
});
