import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { ForgeService } from '../src/index.ts';

/** Feste Uhr: 15.12.2026, 12:00 UTC – Überfälligkeit und relative Filter sind damit unabhängig vom Testtag. */
const NOW = Date.parse('2026-12-15T12:00:00Z');

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage(), { clock: { nowMs: () => NOW } }));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  const tpl = JSON.parse(readFileSync(new URL('../../../schema/templates/leadership.forgetemplate.json', import.meta.url), 'utf8'));
  const r = unwrap(await designer.installTemplate(tpl, { withData: true }));
  const def: AppDefinition = await designer.getDefinition(r.appId);
  const table = (name: string) => def.tables.find((t) => t.name === name)!;
  const field = (t: string, label: string) => table(t).fields.find((f) => f.label === label)!.id;
  const rows = async (t: string) => (await user.query(r.appId, { tableId: table(t).id, limit: 500 })).records;
  const byTitle = async (t: string, title: string) => (await rows(t)).find((x) => x.values[table(t).primaryFieldId] === title)!;
  return { user, appId: r.appId, records: r.records, def, table, field, rows, byTitle };
}

describe('Project Leadership OS (Stufe J)', () => {
  it('Installation mit Beispieldaten; Formeln: Budgetabweichung, Terminverzug, Risikowert, Stakeholder-Strategie, Anzahl', async () => {
    const { records, field, byTitle } = await setup();
    expect(records).toBe(47);
    const portal = await byTitle('Projekte', 'Kundenportal 2.0');
    expect(portal.values[field('Projekte', 'Budgetabweichung')]).toBe(6_000_000n); // 510.000 − 450.000 € in Cent
    expect(portal.values[field('Projekte', 'Terminverzug (Tage)')]).toBe(30);
    expect(portal.values[field('Projekte', 'Aufgaben (Anzahl)')]).toBe(2);
    expect(portal.values[field('Projekte', 'RAID-Einträge (Anzahl)')]).toBe(3);
    const nord = await byTitle('Projekte', 'Standortkonsolidierung Nord');
    expect(nord.values[field('Projekte', 'Terminverzug (Tage)')]).toBe(122);
    const miete = await byTitle('RAID', 'Verzögerung Mietvertrag');
    expect([miete.values[field('RAID', 'Risikowert')], miete.values[field('RAID', 'Einstufung')]]).toEqual([9, 'Kritisch']);
    const annahme = await byTitle('RAID', 'CRM-Schnittstelle bleibt stabil');
    expect([annahme.values[field('RAID', 'Risikowert')], annahme.values[field('RAID', 'Einstufung')]]).toEqual([null, null]);
    expect((await byTitle('Stakeholder', 'Dr. Weber')).values[field('Stakeholder', 'Strategie')]).toBe('Eng einbinden');
    expect((await byTitle('Stakeholder', 'Betriebsrat')).values[field('Stakeholder', 'Strategie')]).toBe('Informieren');
    expect((await byTitle('Stakeholder', 'Einkauf')).values[field('Stakeholder', 'Strategie')]).toBe('Beobachten');
    const pf = await byTitle('Portfolios', 'Digitalisierung');
    expect([pf.values[field('Portfolios', 'Anzahl Projekte')], pf.values[field('Portfolios', 'Forecast gesamt')]]).toEqual([2, 81_500_000n]);
  });

  it('Lücken aus J geschlossen: Formeln über Formeln anderer Tabellen, COUNTIF, relative Datumsfilter', async () => {
    const { user, appId, def, field, byTitle, table } = await setup();
    // MAX über die Formel „Risikowert“ der RAID-Tabelle; COUNTIF über Status und über die Formel „Überfällig“
    const nord = await byTitle('Projekte', 'Standortkonsolidierung Nord');
    expect(nord.values[field('Projekte', 'Höchster Risikowert')]).toBe(9);
    expect(nord.values[field('Projekte', 'Offene RAID-Einträge')]).toBe(2);
    expect(nord.values[field('Projekte', 'Offene Aufgaben')]).toBe(2);
    expect(nord.values[field('Projekte', 'Überfällige Aufgaben')]).toBe(0); // Mietvertrag fällig 20.12., heute 15.12.
    const iso = await byTitle('Projekte', 'ISO-27001-Zertifizierung');
    expect([iso.values[field('Projekte', 'Offene Aufgaben')], iso.values[field('Projekte', 'Höchster Risikowert')], iso.values[field('Projekte', 'Offene RAID-Einträge')]]).toEqual([0, 2, 0]);
    const pf = await byTitle('Portfolios', 'Betrieb und Infrastruktur');
    expect([pf.values[field('Portfolios', 'Projekte auf Rot')], pf.values[field('Portfolios', 'Budgetabweichung gesamt')]]).toEqual([1, 24_200_000n]); // +250.000 € − 8.000 €
    // Relative Filter: Ansicht „Überfällig“ (vor heute, nicht erledigt) und Cockpit-Kennzahlen
    const v = def.views!.find((x) => x.name === 'Überfällig')!;
    const overdue = await user.query(appId, { tableId: table('Aufgaben').id, where: v.config!.filter!, limit: 100 });
    expect(overdue.records.map((r) => r.values[table('Aufgaben').primaryFieldId]).sort()).toEqual(['Wochenbericht an Geschäftsführung']);
    const cockpit = def.dashboards!.find((d) => d.name === 'Executive Cockpit')!;
    const d = unwrap(await user.dashboardData(appId, cockpit.id));
    const kpi = (title: string) => {
      const o = d.widgets.find((x) => x.widgetId === cockpit.widgets.find((w) => w.title === title)!.id)!;
      return o.ok ? o.data.value : o.error.message;
    };
    expect(kpi('Überfällige Aufgaben')).toBe(1);
    expect(kpi('Meilensteine in 30 Tagen')).toBe(0); // nächster Meilenstein 20.01.2027
    expect(def.views!.find((x) => x.name === 'Überfällig')!.config!.filter).toEqual(expect.objectContaining({ op: 'and' }));
  });

  it('Executive Cockpit rechnet; Portfolio-Filter wirkt; Wiki-Verweise in Notizen; Graph verbindet Projekte', async () => {
    const { user, appId, def, table, byTitle } = await setup();
    const cockpit = def.dashboards!.find((d) => d.name === 'Executive Cockpit')!;
    const d = unwrap(await user.dashboardData(appId, cockpit.id));
    const kpi = (title: string) => {
      const w = cockpit.widgets.find((x) => x.title === title)!;
      const o = d.widgets.find((x) => x.widgetId === w.id)!;
      if (!o.ok) throw new Error(o.error.message);
      return o.data;
    };
    expect(d.widgets.every((w) => w.ok)).toBe(true);
    expect(kpi('Aktive Projekte').value).toBe(4);
    expect(kpi('Projekte auf Rot').value).toBe(1);
    expect(kpi('Offene Management-Themen').value).toBe(3);
    expect(kpi('Offene Entscheidungen').value).toBe(2);
    const digital = await byTitle('Portfolios', 'Digitalisierung');
    const filtered = unwrap(await user.dashboardData(appId, cockpit.id, { selections: { [cockpit.filters![0]!.id]: digital.id } }));
    const rot = filtered.widgets.find((w) => w.widgetId === cockpit.widgets.find((x) => x.title === 'Projekte auf Rot')!.id)!;
    expect(rot.ok && rot.data.value).toBe(0);
    const notes = table('Notizen');
    const back = await user.wikiBacklinks(appId, notes.id, (await byTitle('Notizen', 'Wochenrückblick KW 48')).id);
    expect(back.map((b) => b.label)).toEqual(['Vorbereitung SteerCo Dezember']);
    const g = await user.mindGraph({ appId });
    const portal = g.nodes.find((n) => n.label === 'Kundenportal 2.0')!;
    expect(portal.degree).toBeGreaterThanOrEqual(8);
  });
});
