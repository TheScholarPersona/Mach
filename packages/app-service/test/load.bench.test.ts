// Lasttest (Stufe S1): 50 000 Fahrzeuge über den echten Dienst – nur auf Anforderung (FORGE_BENCH=1), nicht in `verify`.
//   FORGE_BENCH=1 FORGE_BENCH_N=50000 pnpm vitest run packages/app-service/test/load.bench.test.ts
// Ergebnisse stehen in docs/benchmarks.md. SQLite läuft hier im Arbeitsspeicher (Node); im Browser mit OPFS ist es langsamer.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { ForgeService } from '../src/index.ts';

const RUN = process.env.FORGE_BENCH === '1';
const N = Number(process.env.FORGE_BENCH_N ?? 50_000);
const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', preis: 'fld_7p1x5m8q2c', kraft: 'fld_5t7y9u1i3o' };

describe.skipIf(!RUN)('Lasttest (Stufe S1)', () => {
  it(`${N} Einträge: Import, erste Seite, Nachladen, Suche, Filter, Dashboard, Export`, async () => {
    const def: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
    def.dashboards = [{ id: 'dsh_last000000', name: 'Last', widgets: [
      { id: 'wdg_anzahl0000', type: 'kpi', title: 'Anzahl', source: { tableId: FZ }, measure: { fn: 'count' } },
      { id: 'wdg_summe00000', type: 'kpi', title: 'Summe', source: { tableId: FZ }, measure: { fn: 'sum', fieldId: F.preis } },
      { id: 'wdg_kraft00000', type: 'bar', title: 'Kraftstoff', source: { tableId: FZ }, measure: { fn: 'count' }, groupBy: { fieldId: F.kraft } },
    ] }];
    const ws = unwrap(await openWorkspace(await createMemoryStorage()));
    const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
    const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
    unwrap(await designer.installApp(def));
    const makes = ['VW', 'Opel', 'BMW', 'Kia', 'Tesla', 'Skoda', 'Ford'];
    const fuels = ['Benzin', 'Diesel', 'Elektro', 'Hybrid'];
    const rows = Array.from({ length: N }, (_, i) => ({ kennzeichen: `B-${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + (Math.floor(i / 26) % 26))} ${(i % 9999) + 1}`, hersteller: makes[i % makes.length], kraftstoff: fuels[i % fuels.length], kaufpreis: `${10000 + (i % 50000)}.${String(i % 100).padStart(2, '0')}` }));
    const t: Record<string, number> = {};
    const time = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
      const s = performance.now();
      const r = await fn();
      t[name] = Math.round(performance.now() - s);
      return r;
    };
    unwrap(await time('Import-Vorschau (Plan und Prüfung)', () => user.importData(APP, rows, { mode: 'add', target: 'fahrzeuge', dryRun: true })));
    const imp = unwrap(await time('Import (eine Transaktion)', () => user.importData(APP, rows, { mode: 'add', target: 'fahrzeuge' })));
    expect(imp.executed).toBe(true);
    const first = await time('Erste Seite (500, sortiert)', () => user.query(APP, { tableId: FZ, limit: 500, orderBy: [{ fieldId: F.kz, dir: 'asc' }] }));
    expect(first.total).toBe(N);
    await time('Nachladen (Seite bei Versatz 25 000)', () => user.query(APP, { tableId: FZ, limit: 500, offset: Math.min(25_000, N - 500), orderBy: [{ fieldId: F.kz, dir: 'asc' }] }));
    const search = await time('Volltextsuche „tesla“', () => user.query(APP, { tableId: FZ, limit: 500, search: 'tesla' }));
    expect(search.total).toBeGreaterThan(0);
    await time('Filter Hersteller = Kia', () => user.query(APP, { tableId: FZ, limit: 500, where: { op: 'eq', field: F.hersteller, value: 'Kia' } }));
    await time('Suche über alle Apps', () => user.searchAll('opel', 10));
    const dash = unwrap(await time('Dashboard (3 Widgets)', () => user.dashboardData(APP, 'dsh_last000000')));
    expect(dash.widgets).toHaveLength(3);
    await time('JSON-Export der Tabelle', () => user.exportData(APP, { tableId: FZ }));
    await time('CSV-Export der Tabelle', () => user.exportCsv(APP, FZ));
    await time('Nexus (Kennzahlen, zuletzt bearbeitet)', () => user.nexus(12));
    console.log(`\nLasttest mit ${N.toLocaleString('de-DE')} Einträgen (Node, SQLite im Arbeitsspeicher):\n${Object.entries(t).map(([k, v]) => `  ${k.padEnd(42)} ${String(v).padStart(7)} ms`).join('\n')}\n`);
  }, 600_000);
});
