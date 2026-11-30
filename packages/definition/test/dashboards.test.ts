import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dashboardFieldIds, validateDefinition, type AppDefinition, type WidgetDef } from '../src/index.ts';

const example = (): AppDefinition => JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
const FZ = 'tbl_8k2m4q7x1p';
const F = { preis: 'fld_7p1x5m8q2c', km: 'fld_0q4w6e8r1t', kraft: 'fld_5t7y9u1i3o', kauf: 'fld_1w3e5r7t9y', hersteller: 'fld_3n9v0r2k1a', halter: 'fld_2a4s6d8f0g', aktiv: 'fld_8u0i2o4p6a', jeKm: 'fld_4d6f8g0h2j' };

const w = (id: string, over: Partial<WidgetDef>): WidgetDef => ({ id: `wdg_${id.padEnd(10, '0')}`, type: 'kpi', title: id, source: { tableId: FZ }, measure: { fn: 'count' }, ...over });

function withDashboard(widgets: WidgetDef[]): AppDefinition {
  const d = example();
  d.dashboards = [{ id: 'dsh_flotte0000', name: 'Flotte', widgets }];
  return d;
}
const codes = (d: AppDefinition) => validateDefinition(d).issues.filter((i) => i.severity === 'error').map((i) => `${i.code}@${i.path}`);

describe('Dashboards im Schema (Stufe D)', () => {
  it('ein typisches Dashboard ist gültig und kann in der Navigation stehen', () => {
    const d = withDashboard([
      w('anzahl', { width: 1 }),
      w('wert', { measure: { fn: 'sum', fieldId: F.preis }, source: { tableId: FZ, filter: { op: 'eq', field: F.aktiv, value: true } } }),
      w('kraft', { type: 'donut', groupBy: { fieldId: F.kraft } }),
      w('herst', { type: 'bar', measure: { fn: 'avg', fieldId: F.km }, groupBy: { fieldId: F.hersteller }, sort: 'value_desc', limit: 5, width: 2 }),
      w('kauf', { type: 'line', measure: { fn: 'sum', fieldId: F.preis }, groupBy: { fieldId: F.kauf, bucket: 'month' }, width: 4 }),
      w('halter', { type: 'table', groupBy: { fieldId: F.halter } }),
    ]);
    d.navigation!.items.push({ id: 'nav_dashboard0', label: 'Übersicht', target: { type: 'dashboard', id: 'dsh_flotte0000' } });
    expect(codes(d)).toEqual([]);
    expect([...dashboardFieldIds(d.dashboards![0]!)].sort()).toEqual([F.aktiv, F.halter, F.hersteller, F.km, F.kauf, F.kraft, F.preis].sort());
  });

  it('meldet fachliche Fehler je Widget', () => {
    const p = '/dashboards/0/widgets';
    expect(codes(withDashboard([w('a', { measure: { fn: 'sum' } })]))).toEqual([`widget.measure_field@${p}/0/measure`]);
    expect(codes(withDashboard([w('a', { measure: { fn: 'sum', fieldId: F.hersteller } })]))).toEqual([`widget.measure_type@${p}/0/measure/fieldId`]);
    expect(codes(withDashboard([w('a', { measure: { fn: 'max', fieldId: F.jeKm } })]))).toEqual([`widget.measure_type@${p}/0/measure/fieldId`]); // Formel
    expect(codes(withDashboard([w('a', { groupBy: { fieldId: F.kraft } })]))).toEqual([`widget.kpi_group@${p}/0/groupBy`]);
    expect(codes(withDashboard([w('a', { type: 'bar' })]))).toEqual([`widget.group_missing@${p}/0`]);
    expect(codes(withDashboard([w('a', { type: 'bar', groupBy: { fieldId: F.kauf } })]))).toEqual([`widget.bucket_missing@${p}/0/groupBy`]);
    expect(codes(withDashboard([w('a', { type: 'bar', groupBy: { fieldId: F.kraft, bucket: 'year' } })]))).toEqual([`widget.bucket_type@${p}/0/groupBy/bucket`]);
    expect(codes(withDashboard([w('a', { type: 'line', groupBy: { fieldId: F.kraft } })]))).toEqual([`widget.line_date@${p}/0/groupBy/fieldId`]);
    expect(codes(withDashboard([w('a', { type: 'bar', groupBy: { fieldId: F.km } })]))).toEqual([`widget.group_type@${p}/0/groupBy/fieldId`]);
    expect(codes(withDashboard([w('a', { type: 'bar', groupBy: { fieldId: 'fld_9n1m3q5w7e' } })]))).toContain(`ref.field_wrong_table@${p}/0/groupBy/fieldId`);
    expect(codes(withDashboard([w('a', { source: { tableId: 'tbl_fehltxxxxx' } })]))).toEqual([`ref.table_missing@${p}/0/source/tableId`]);
    expect(codes(withDashboard([w('a', {}), w('a', {})]))).toEqual([`id.duplicate@${p}/1/id`]);
  });

  it('Struktur: unbekannte Widget-Typen und Breiten außerhalb 1–4 sind ungültig', () => {
    const bad = withDashboard([w('a', { type: 'pie' as never, width: 5 })]);
    const r = validateDefinition(bad);
    expect(r.valid).toBe(false);
    const nav = example();
    nav.navigation!.items.push({ id: 'nav_dashboard0', label: 'X', target: { type: 'dashboard', id: 'dsh_gibtsnicht' } });
    expect(codes(nav)).toEqual(['nav.target_missing@/navigation/items/2/target']);
  });
});
