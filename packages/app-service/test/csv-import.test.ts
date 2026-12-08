import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { ForgeService } from '../src/index.ts';
import { csvToRows, detectSeparator, localDateTime, parseCsv } from '../src/csv-import.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const HA = 'tbl_1z3x5c7v9b';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', preis: 'fld_7p1x5m8q2c', kraft: 'fld_5t7y9u1i3o', halter: 'fld_2a4s6d8f0g', name: 'fld_7c9v1b3n5m', datum: 'fld_1w3e5r7t9y', aktiv: 'fld_8u0i2o4p6a', km: 'fld_0q4w6e8r1t' };
const def = (): AppDefinition => JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
const enc = (s: string) => new TextEncoder().encode(s);

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  unwrap(await designer.installApp(def()));
  const add = async (tableId: string, values: Record<string, unknown>) => {
    const r = await user.execute({ type: 'record.create', appId: APP, tableId, values: values as never });
    if (!r.ok) throw new Error(`${r.error.message} ${JSON.stringify(r.fieldIssues)}`);
    return r.record!;
  };
  return { user, add };
}

describe('CSV lesen (Stufe E7)', () => {
  it('Trennzeichen erkennen; Anführungszeichen, doppelte Anführungszeichen, Zeilenumbrüche in Zellen, BOM, CRLF, leere Zeilen', () => {
    expect([detectSeparator('a;b;c\n1,5;2;3'), detectSeparator('a,b,c'), detectSeparator('a\tb\tc'), detectSeparator('"x;y",b,c')]).toEqual([';', ',', '\t', ',']);
    expect(parseCsv('\uFEFFName;Notiz\r\n"Müller; Hans";"Sagt ""Hallo""\nzweite Zeile"\r\n\r\nB;\r\n')).toEqual([['Name', 'Notiz'], ['Müller; Hans', 'Sagt "Hallo"\nzweite Zeile'], ['B', '']]);
  });

  it('Spalten per Bezeichnung oder Schlüssel, Spalte „ID“, unbekannte Spalten gemeldet, Formelschutz entfernt, Mehrfachauswahl und lokale Zeitpunkte', () => {
    const t = def().tables[0]!;
    const r = unwrap(csvToRows(t, parseCsv("ID;Kennzeichen;hersteller;Farbe;Modell\nrec_1;M-A 1;VW;rot;'=Golf\n;M-B 2;;blau;"), { zoneOffsetMinutes: 60 }));
    expect(r.unknown).toEqual(['Farbe']);
    expect(r.rows).toEqual([
      { id: 'rec_1', values: { kennzeichen: 'M-A 1', hersteller: 'VW', modell: '=Golf' } },
      { values: { kennzeichen: 'M-B 2', hersteller: null, modell: null } },
    ]);
    expect(localDateTime('01.05.2026, 13:45', 120)).toBe('2026-05-01T11:45:00.000Z');
    expect(localDateTime('1.5.2026 08:05:09', 0)).toBe('2026-05-01T08:05:09.000Z');
    expect(localDateTime('2026-05-01', 0)).toBeNull();
    const none = csvToRows(t, parseCsv('A;B\n1;2'), { zoneOffsetMinutes: 0 });
    expect(!none.ok && none.error.code).toBe('import.format');
  });

  it('Eigenschaft: was parseCsv liest, kann ein RFC-4180-Schreiber erzeugt haben (Rundlauf beliebiger Zellen)', () => {
    const write = (rows: string[][]) => rows.map((r) => r.map((c) => (/[";\n\r]/.test(c) || c === '' ? `"${c.replace(/"/g, '""')}"` : c)).join(';')).join('\r\n');
    fc.assert(
      fc.property(fc.array(fc.array(fc.string({ maxLength: 12 }), { minLength: 2, maxLength: 2 }), { minLength: 1, maxLength: 6 }), (rows) => {
        const table = [['Kopf A', 'Kopf B'], ...rows];
        const back = parseCsv(write(table), ';');
        // Zeilen nur aus leeren Zellen überspringt der Leser
        return JSON.stringify(back) === JSON.stringify(table.filter((r) => r.some((c) => c !== '')));
      }),
    );
  });
});

describe('CSV-Export und -Import über den Dienst (Stufe E7)', () => {
  it('Export mit Namen der Verknüpfungen und Spalte „ID“; Import über Namen und Werte wie angezeigt; Windows-1252; Vorschau und Ausführung', async () => {
    const a = await setup();
    const h = await a.add(HA, { [F.name]: 'Erika Muster' });
    await a.add(FZ, { [F.kz]: 'B-CS 1', [F.hersteller]: 'VW', [F.preis]: 2_499_990n, [F.halter]: h.id, [F.datum]: '2024-03-01', [F.aktiv]: true, [F.km]: 163_400 });
    const csv = await a.user.exportCsv(APP, FZ, { idColumn: true });
    const lines = csv.text.replace(/^\uFEFF/, '').split('\r\n');
    expect(lines[0]!.startsWith('ID;Kennzeichen;Hersteller;')).toBe(true);
    expect(lines[1]).toContain('Erika Muster');
    expect(lines[1]).toContain('24.999,90');
    // Windows-1252, Komma als Trennzeichen, Halter per Name, deutsche Zahlen und Datum
    // Ö = 0xD6, € = 0x80 in Windows-1252
    const bytes = new Uint8Array([...enc('Kennzeichen,Hersteller,Kaufpreis,Kaufdatum,Halter,Im Bestand\nB-CS 2,'), 0xd6, ...enc('ko,"1.250,50 '), 0x80, ...enc('",15.02.2025,Erika Muster,Ja\n')]);
    const preview = unwrap(await a.user.importCsv(APP, FZ, bytes, { mode: 'upsert', match: { fahrzeuge: 'kennzeichen' }, dryRun: true }));
    expect(preview.tables[0]).toMatchObject({ create: 1, update: 0, errors: [] });
    unwrap(await a.user.importCsv(APP, FZ, bytes, { mode: 'upsert', match: { fahrzeuge: 'kennzeichen' } }));
    const r = (await a.user.query(APP, { tableId: FZ, where: { op: 'eq', field: F.kz, value: 'B-CS 2' } })).records[0]!;
    expect([r.values[F.hersteller], r.values[F.preis], r.values[F.datum], r.values[F.halter], r.values[F.aktiv]]).toEqual(['Öko', 125_050n, '2025-02-15', h.id, true]);
    // Unbekannter Name → Fehler mit Zeile; nichts geändert
    const bad = unwrap(await a.user.importCsv(APP, FZ, enc('Kennzeichen;Hersteller;Halter;Lieblingsfarbe\nB-CS 3;Kia;Niemand;rot\n'), { mode: 'add' }));
    expect([bad.executed, bad.tables[0]!.errors, bad.ignoredColumns]).toEqual([false, [{ row: 1, message: '„Halter“: „Niemand“ gibt es in „Halter“ nicht' }], ['Lieblingsfarbe']]);
  }, 30_000);

  it('Eigenschaft: CSV-Export mit ID-Spalte und Abgleich-Import in einen leeren Arbeitsbereich ergeben dieselben Daten', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            kz: fc.tuple(fc.constantFrom('B', 'HH', 'KÖN'), fc.constantFrom('A', 'XY'), fc.integer({ min: 1, max: 9999 })).map(([x, y, n]) => `${x}-${y} ${n}`),
            hersteller: fc.string({ minLength: 1, maxLength: 20 }).filter((s) => s.trim() === s && s.length > 0),
            cents: fc.option(fc.bigInt({ min: 0n, max: 10n ** 11n })),
            km: fc.option(fc.integer({ min: 0, max: 2_000_000 })),
            aktiv: fc.option(fc.boolean()),
          }),
          { maxLength: 5 },
        ),
        async (rows) => {
          const a = await setup();
          const seen = new Set<string>();
          for (const r of rows) {
            if (seen.has(r.kz)) continue;
            seen.add(r.kz);
            await a.add(FZ, { [F.kz]: r.kz, [F.hersteller]: r.hersteller, ...(r.cents !== null ? { [F.preis]: r.cents } : {}), ...(r.km !== null ? { [F.km]: r.km } : {}), ...(r.aktiv !== null ? { [F.aktiv]: r.aktiv } : {}) });
          }
          const csv = await a.user.exportCsv(APP, FZ, { idColumn: true });
          const b = await setup();
          const res = await b.user.importCsv(APP, FZ, enc(csv.text), { mode: 'sync', confirmRemove: true });
          if (!res.ok || !res.value.executed) return false;
          const strip = (t: string) => JSON.parse(t).tables[0].records.map((r: { id: string; values: Record<string, unknown> }) => ({ ...r, values: { ...r.values, erstellt: null } }));
          return JSON.stringify(strip((await b.user.exportData(APP, { tableId: FZ })).text)) === JSON.stringify(strip((await a.user.exportData(APP, { tableId: FZ })).text));
        },
      ),
      // Gegenbeispiel aus CI: Wert beginnt schon mit ' vor einem Formelzeichen
      { numRuns: 10, examples: [[[{ kz: 'B-A 1', hersteller: "'@!", cents: null, km: null, aktiv: null }]]] },
    );
  }, 120_000);
});
