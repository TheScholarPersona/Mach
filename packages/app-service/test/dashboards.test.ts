import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition, WidgetDef } from '@forge/definition';
import { ForgeService, type SessionService, type WidgetOutcome } from '../src/index.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const HA = 'tbl_1z3x5c7v9b';
const F = {
  kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', preis: 'fld_7p1x5m8q2c', kauf: 'fld_1w3e5r7t9y', km: 'fld_0q4w6e8r1t',
  kraft: 'fld_5t7y9u1i3o', aktiv: 'fld_8u0i2o4p6a', halter: 'fld_2a4s6d8f0g', name: 'fld_7c9v1b3n5m', zul: 'fld_zulassung01',
};
const OPT = { benzin: 'opt_benzin0001', diesel: 'opt_diesel0001', elektro: 'opt_elektro001' };

const W = (id: string, over: Partial<WidgetDef>): WidgetDef => ({ id: `wdg_${id.padEnd(10, '0')}`, type: 'kpi', title: id, source: { tableId: FZ }, measure: { fn: 'count' }, ...over });

function definition(widgets: WidgetDef[]): AppDefinition {
  const def: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
  def.tables[0]!.fields.push({ id: F.zul, key: 'zulassung', label: 'Zulassung', type: 'datetime' });
  def.dashboards = [{ id: 'dsh_flotte0000', name: 'Flotte', widgets }];
  return def;
}

async function setup(widgets: WidgetDef[]): Promise<{ user: SessionService }> {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const r = await designer.installApp(definition(widgets));
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return { user: svc.session({ actor: 'user:local', role: 'user', origin: 'ui' }) };
}

let n = 0;
async function car(user: SessionService, v: Record<string, unknown>): Promise<string> {
  const r = await user.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: `M-T ${++n}`, [F.hersteller]: 'VW', ...v } as never });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.record!.id;
}

const byId = (ws: WidgetOutcome[]) => Object.fromEntries(ws.map((w) => [w.widgetId.slice(4).replace(/0+$/, ''), w]));
const data = (o: WidgetOutcome | undefined) => {
  if (!o || !o.ok) throw new Error(`Widget-Fehler: ${JSON.stringify(o)}`);
  return o.data;
};

describe('Dashboard-Auswertung (Stufe D2)', () => {
  it('Kennzahlen exakt: Anzahl, Summe, Durchschnitt (half_even), Min, Max, Filter, Papierkorb', async () => {
    const { user } = await setup([
      W('anzahl', {}),
      W('summe', { measure: { fn: 'sum', fieldId: F.preis } }),
      W('schnitt', { measure: { fn: 'avg', fieldId: F.preis } }),
      W('kmschnitt', { measure: { fn: 'avg', fieldId: F.km } }),
      W('min', { measure: { fn: 'min', fieldId: F.preis } }),
      W('max', { measure: { fn: 'max', fieldId: F.km } }),
      W('mitpreis', { measure: { fn: 'count', fieldId: F.preis } }),
      W('aktiv', { measure: { fn: 'sum', fieldId: F.preis }, source: { tableId: FZ, filter: { op: 'eq', field: F.aktiv, value: true } } }),
    ]);
    await car(user, { [F.preis]: 10n, [F.km]: 1, [F.aktiv]: true }); // 0,10 €
    await car(user, { [F.preis]: 20n, [F.km]: 2, [F.aktiv]: false }); // 0,20 €
    await car(user, { [F.preis]: 5n, [F.km]: 2 }); // 0,05 €
    await car(user, { [F.km]: 0 });
    const gone = await car(user, { [F.preis]: 1_000_000n });
    await user.execute({ type: 'record.delete', appId: APP, tableId: FZ, recordId: gone });

    const w = byId(unwrap(await user.dashboardData(APP, 'dsh_flotte0000')).widgets);
    expect(data(w.anzahl).value).toBe(4);
    expect(data(w.summe)).toMatchObject({ value: 35n, spec: { type: 'currency' } }); // 0,35 € – exakt
    expect(data(w.schnitt).value).toBe(12n); // 0,35 / 3 = 0,11666… → 0,12
    expect(data(w.kmschnitt)).toMatchObject({ value: 125n, spec: { type: 'decimal', options: { scale: 2 } } }); // 5/4 = 1,25
    expect(data(w.min).value).toBe(5n);
    expect(data(w.max).value).toBe(2);
    expect(data(w.mitpreis).value).toBe(3);
    expect(data(w.aktiv)).toMatchObject({ value: 15n, count: 3 }); // „Im Bestand“ ist standardmäßig Ja
  });

  it('Gruppen: Auswahl, Ja/Nein, Verknüpfung (Namen), Sortierung, Begrenzung', async () => {
    const { user } = await setup([
      W('kraft', { type: 'donut', groupBy: { fieldId: F.kraft } }),
      W('kraftlabel', { type: 'bar', groupBy: { fieldId: F.kraft }, sort: 'label' }),
      W('top1', { type: 'bar', groupBy: { fieldId: F.kraft }, limit: 1 }),
      W('aktiv', { type: 'table', measure: { fn: 'sum', fieldId: F.preis }, groupBy: { fieldId: F.aktiv }, sort: 'value_asc' }),
      W('halter', { type: 'bar', groupBy: { fieldId: F.halter } }),
    ]);
    const h = await user.execute({ type: 'record.create', appId: APP, tableId: HA, values: { [F.name]: 'Erika Muster' } as never });
    const hid = h.ok ? h.record!.id : '';
    await car(user, { [F.kraft]: OPT.diesel, [F.preis]: 100n, [F.aktiv]: true, [F.halter]: hid });
    await car(user, { [F.kraft]: OPT.diesel, [F.preis]: 100n, [F.aktiv]: true, [F.halter]: hid });
    await car(user, { [F.kraft]: OPT.elektro, [F.preis]: 300n, [F.aktiv]: false });
    await car(user, { [F.preis]: 1n });

    const w = byId(unwrap(await user.dashboardData(APP, 'dsh_flotte0000')).widgets);
    expect(data(w.kraft).groups!.map((g) => `${g.label}=${String(g.value)}`)).toEqual(['Diesel=2', 'Elektro=1', '(leer)=1']); // Gleichstand: „leer“ zuletzt
    expect(data(w.kraftlabel).groups!.map((g) => g.label)).toEqual(['Diesel', 'Elektro', '(leer)']); // Reihenfolge der Optionen
    expect(data(w.top1)).toMatchObject({ truncated: true, groups: [{ label: 'Diesel', value: 2 }] });
    expect(data(w.aktiv).groups!.map((g) => `${g.label}=${String(g.value)}`)).toEqual(['Ja=201', 'Nein=300']); // ohne Angabe: Standardwert Ja
    expect(data(w.halter).groups!.map((g) => `${g.label}=${String(g.value)}`)).toEqual(['Erika Muster=2', '(leer)=2']);
  });

  it('Zeitraster: Monat chronologisch (Linie, neueste N), Quartal, Woche (ISO), Zeitpunkt in Anzeigezeitzone', async () => {
    const { user } = await setup([
      W('monat', { type: 'line', measure: { fn: 'sum', fieldId: F.preis }, groupBy: { fieldId: F.kauf, bucket: 'month' }, limit: 2 }),
      W('quartal', { type: 'bar', groupBy: { fieldId: F.kauf, bucket: 'quarter' }, sort: 'label' }),
      W('woche', { type: 'bar', groupBy: { fieldId: F.kauf, bucket: 'week' }, sort: 'label' }),
      W('tag', { type: 'bar', groupBy: { fieldId: F.zul, bucket: 'day' }, sort: 'label' }),
    ]);
    await car(user, { [F.kauf]: '2026-01-15', [F.preis]: 100n });
    await car(user, { [F.kauf]: '2026-02-01', [F.preis]: 50n });
    await car(user, { [F.kauf]: '2026-02-28', [F.preis]: 25n, [F.zul]: '2026-11-30T23:30:00.000Z' });
    await car(user, { [F.kauf]: '2026-11-29', [F.preis]: 1n }); // Sonntag → Woche ab Montag 23.11.

    const utc = byId(unwrap(await user.dashboardData(APP, 'dsh_flotte0000')).widgets);
    expect(data(utc.monat)).toMatchObject({ truncated: true, groups: [{ key: '2026-02', value: 75n }, { key: '2026-11', value: 1n }] });
    expect(data(utc.monat).groups!.map((g) => g.label)).toEqual(['Feb. 2026', 'Nov. 2026']);
    expect(data(utc.quartal).groups!.map((g) => `${g.key}=${String(g.value)}`)).toEqual(['2026-Q1=3', '2026-Q4=1']);
    expect(data(utc.woche).groups!.map((g) => `${g.key}|${g.label}`)).toEqual(['2026-01-12|KW 3 2026', '2026-01-26|KW 5 2026', '2026-02-23|KW 9 2026', '2026-11-23|KW 48 2026']);
    expect(data(utc.tag).groups!.map((g) => g.key)).toEqual(['2026-11-30', null]);

    const berlin = byId(unwrap(await user.dashboardData(APP, 'dsh_flotte0000', { zoneOffsetMinutes: 60 })).widgets);
    expect(data(berlin.tag).groups![0]!.key).toBe('2026-12-01');
  });

  it('ein fehlerhaftes Widget blockiert die anderen nicht; Vorschau für den Designer', async () => {
    const { user } = await setup([W('ok', {})]);
    await car(user, {});
    const bad = W('kaputt', { type: 'bar' }); // ohne Gruppierung
    const p = await user.widgetPreview(APP, bad);
    expect(!p.ok && p.error.code).toBe('widget.group_missing');
    const good = await user.widgetPreview(APP, W('neu', { measure: { fn: 'count' } }));
    expect(good.ok && good.data.value).toBe(1);
    expect((await user.dashboardData(APP, 'dsh_gibtsnicht')).ok).toBe(false);
  });

  it('Eigenschaft: Summe der Gruppen = Gesamtsumme (exakt)', async () => {
    const { user } = await setup([W('g', { type: 'table', measure: { fn: 'sum', fieldId: F.preis }, groupBy: { fieldId: F.kraft }, limit: 100 })]);
    const opts = [OPT.benzin, OPT.diesel, OPT.elektro, null];
    await fc.assert(
      fc.asyncProperty(fc.array(fc.tuple(fc.constantFrom(...opts), fc.bigInt({ min: 0n, max: 10n ** 12n })), { minLength: 1, maxLength: 6 }), async (rows) => {
        for (const [k, p] of rows) await car(user, { [F.kraft]: k, [F.preis]: p });
        const d = data(unwrap(await user.dashboardData(APP, 'dsh_flotte0000')).widgets[0]);
        const sum = d.groups!.reduce((s, g) => s + (g.value as bigint), 0n);
        return sum === d.value && d.groups!.reduce((s, g) => s + g.count, 0) === d.count;
      }),
      { numRuns: 15 },
    );
  });
});
