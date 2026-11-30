import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { EMPTY_CHOICE, openWorkspace, periodFilter, periodRange } from '@forge/data-engine';
import { validateDefinition, type AppDefinition, type DashboardFilterDef } from '@forge/definition';
import { ForgeService, type SessionService, type WidgetOutcome } from '../src/index.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const HA = 'tbl_1z3x5c7v9b';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', preis: 'fld_7p1x5m8q2c', kauf: 'fld_1w3e5r7t9y', kraft: 'fld_5t7y9u1i3o', aktiv: 'fld_8u0i2o4p6a', halter: 'fld_2a4s6d8f0g', name: 'fld_7c9v1b3n5m', zul: 'fld_zulassung01' };
const OPT = { benzin: 'opt_benzin0001', diesel: 'opt_diesel0001' };
const NOW = Date.parse('2026-11-30T23:30:00.000Z'); // in Berlin (UTC+1) schon der 1.12.

const filters: DashboardFilterDef[] = [
  { id: 'flt_zeitraum001', kind: 'period', label: 'Kaufdatum', tableId: FZ, fieldId: F.kauf, defaultPeriod: 'this_year' },
  { id: 'flt_kraftstoff1', kind: 'choice', label: 'Kraftstoff', tableId: FZ, fieldId: F.kraft },
  { id: 'flt_zulassung01', kind: 'period', label: 'Zulassung', tableId: FZ, fieldId: F.zul },
  { id: 'flt_halter00001', kind: 'choice', label: 'Halter', tableId: FZ, fieldId: F.halter },
];

function definition(): AppDefinition {
  const def: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
  def.tables[0]!.fields.push({ id: F.zul, key: 'zulassung', label: 'Zulassung', type: 'datetime' });
  def.dashboards = [
    {
      id: 'dsh_flotte0000',
      name: 'Flotte',
      filters,
      widgets: [
        { id: 'wdg_anzahl0000', type: 'kpi', title: 'Anzahl', source: { tableId: FZ }, measure: { fn: 'count' } },
        { id: 'wdg_summe00000', type: 'kpi', title: 'Summe Benzin', source: { tableId: FZ, filter: { op: 'eq', field: F.kraft, value: OPT.benzin } }, measure: { fn: 'sum', fieldId: F.preis } },
        { id: 'wdg_halter0000', type: 'kpi', title: 'Halter', source: { tableId: HA }, measure: { fn: 'count' } },
      ],
    },
  ];
  return def;
}

async function setup(): Promise<SessionService> {
  const ws = unwrap(await openWorkspace(await createMemoryStorage(), { clock: { nowMs: () => NOW } }));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const r = await svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' }).installApp(definition());
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
}

let n = 0;
const car = async (u: SessionService, v: Record<string, unknown>) => {
  const r = await u.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: `M-F ${++n}`, [F.hersteller]: 'VW', ...v } as never });
  if (!r.ok) throw new Error(JSON.stringify(r));
};
const values = (ws: WidgetOutcome[]) => ws.map((o) => (o.ok ? o.data.value : o.error.code));

describe('Zeiträume (Stufe D5)', () => {
  it('Voreinstellungen inklusive Monats-, Quartals- und Jahresgrenzen', () => {
    expect(periodRange('all', '2026-03-15')).toBeNull();
    expect(periodRange('last_7_days', '2026-03-01')).toEqual({ from: '2026-02-23', to: '2026-03-01' });
    expect(periodRange('this_month', '2028-02-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(periodRange('last_month', '2026-01-05')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(periodRange('this_quarter', '2026-11-30')).toEqual({ from: '2026-10-01', to: '2026-12-31' });
    expect(periodRange('last_year', '2026-06-01')).toEqual({ from: '2025-01-01', to: '2025-12-31' });
  });

  it('Zeitpunkte: Tagesgrenzen in der Anzeigezeitzone', () => {
    const f = { id: F.zul, key: 'z', label: 'Z', type: 'datetime' as const };
    expect(periodFilter(f, { from: '2026-12-01', to: '2026-12-01' }, 60)).toEqual({
      op: 'and',
      args: [
        { op: 'gte', field: F.zul, value: '2026-11-30T23:00:00.000Z' },
        { op: 'lt', field: F.zul, value: '2026-12-01T23:00:00.000Z' },
      ],
    });
  });
});

describe('Dashboard-Filter: Prüfung', () => {
  it('Feldtypen und Wirkung werden geprüft', () => {
    const d = definition();
    expect(validateDefinition(d).issues.filter((i) => i.severity === 'error')).toEqual([]);
    d.dashboards![0]!.filters = [
      { id: 'flt_falsch0001', kind: 'period', label: 'X', tableId: FZ, fieldId: F.kraft },
      { id: 'flt_falsch0002', kind: 'choice', label: 'Y', tableId: FZ, fieldId: F.preis, defaultPeriod: 'today' },
      { id: 'flt_rueckwaert', kind: 'choice', label: 'Z', tableId: HA, fieldId: 'fld_9n1m3q5w7e' },
    ];
    const issues = validateDefinition(d).issues.map((i) => `${i.severity}:${i.code}`);
    expect(issues).toEqual(expect.arrayContaining(['error:filter.period_type', 'error:filter.choice_type', 'error:filter.default_period']));
    expect(issues.filter((i) => i === 'error:filter.choice_type')).toHaveLength(2); // Rückwärtsfeld ist nicht filterbar
  });
});

describe('Dashboard-Filter: Wirkung auf Daten', () => {
  it('Voreinstellung, Auswahl, „ohne Wert“, Zeitzone; nur Widgets derselben Tabelle', async () => {
    const u = await setup();
    const h = await u.execute({ type: 'record.create', appId: APP, tableId: HA, values: { [F.name]: 'Erika' } as never });
    const hid = h.ok ? h.record!.id : '';
    await car(u, { [F.kauf]: '2026-02-01', [F.kraft]: OPT.benzin, [F.preis]: 100n, [F.halter]: hid });
    await car(u, { [F.kauf]: '2026-11-30', [F.kraft]: OPT.diesel, [F.preis]: 200n, [F.zul]: '2026-11-30T23:15:00.000Z' });
    await car(u, { [F.kauf]: '2025-12-31', [F.kraft]: OPT.benzin, [F.preis]: 400n });
    await car(u, { [F.preis]: 800n, [F.kraft]: OPT.benzin }); // ohne Kaufdatum

    const data = async (selections: Record<string, string>, zone = 0) => {
      const r = unwrap(await u.dashboardData(APP, 'dsh_flotte0000', { selections, zoneOffsetMinutes: zone }));
      return { today: r.today, v: values(r.widgets) };
    };
    // Voreinstellung „dieses Jahr“ (2026): zwei Fahrzeuge; Benzin-Summe nur 100; Halter-Widget unberührt
    expect(await data({})).toEqual({ today: '2026-11-30', v: [2, 100n, 1] });
    expect((await data({ flt_zeitraum001: 'all' })).v).toEqual([4, 1300n, 1]);
    expect((await data({ flt_zeitraum001: 'last_year' })).v).toEqual([1, 400n, 1]);
    expect((await data({ flt_zeitraum001: 'all', flt_kraftstoff1: OPT.diesel })).v).toEqual([1, null, 1]);
    expect((await data({ flt_zeitraum001: 'all', flt_kraftstoff1: EMPTY_CHOICE })).v).toEqual([0, null, 1]);
    expect((await data({ flt_zeitraum001: 'all', flt_halter00001: hid })).v).toEqual([1, 100n, 1]);
    // Zeitpunkt 23:15 UTC am 30.11.: in UTC „heute“, in Berlin (UTC+1) gehört er zum 1.12. = heute dort
    expect((await data({ flt_zeitraum001: 'all', flt_zulassung01: 'today' })).v[0]).toBe(1);
    const berlin = await data({ flt_zeitraum001: 'all', flt_zulassung01: 'today' }, 60);
    expect(berlin).toEqual({ today: '2026-12-01', v: [1, null, 1] });
    expect((await data({ flt_zeitraum001: 'all', flt_zulassung01: 'last_7_days' }, -600)).v[0]).toBe(1);
  });
});
