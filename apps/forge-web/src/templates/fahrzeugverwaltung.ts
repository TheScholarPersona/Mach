/**
 * Vorlage „Fahrzeugverwaltung“ für neue Arbeitsbereiche: die Beispieldefinition (unverändertes Fixture, Regel 8)
 * plus ein Start-Dashboard (Stufe D). IDs sind fest, damit die Vorlage reproduzierbar ist.
 */
import type { AppDefinition } from '@forge/definition';
import example from '../../../../schema/examples/fahrzeugverwaltung.forge.json';

const FZ = 'tbl_8k2m4q7x1p';

export function fahrzeugverwaltungTemplate(): AppDefinition {
  const def = structuredClone(example) as AppDefinition;
  def.dashboards = [
    {
      id: 'dsh_uebersicht01',
      name: 'Übersicht',
      description: 'Bestand und Kosten der Flotte auf einen Blick.',
      filters: [
        { id: 'flt_kaufdatum01', kind: 'period', label: 'Kaufdatum', tableId: FZ, fieldId: 'fld_1w3e5r7t9y' },
        { id: 'flt_kraftstoff1', kind: 'choice', label: 'Kraftstoff', tableId: FZ, fieldId: 'fld_5t7y9u1i3o' },
      ],
      widgets: [
        { id: 'wdg_anzahl00001', type: 'kpi', title: 'Fahrzeuge im Bestand', source: { tableId: FZ, filter: { op: 'eq', field: 'fld_8u0i2o4p6a', value: true } }, measure: { fn: 'count' } },
        { id: 'wdg_wert0000001', type: 'kpi', title: 'Kaufpreis gesamt', source: { tableId: FZ }, measure: { fn: 'sum', fieldId: 'fld_7p1x5m8q2c' } },
        { id: 'wdg_kmschnitt01', type: 'kpi', title: 'Ø Kilometerstand', source: { tableId: FZ }, measure: { fn: 'avg', fieldId: 'fld_0q4w6e8r1t' } },
        { id: 'wdg_teuerst0001', type: 'kpi', title: 'Teuerstes Fahrzeug', source: { tableId: FZ }, measure: { fn: 'max', fieldId: 'fld_7p1x5m8q2c' } },
        { id: 'wdg_kraftstoff1', type: 'donut', title: 'Fahrzeuge je Kraftstoff', width: 2, source: { tableId: FZ }, measure: { fn: 'count' }, groupBy: { fieldId: 'fld_5t7y9u1i3o' }, sort: 'label' },
        { id: 'wdg_hersteller1', type: 'bar', title: 'Kaufpreis je Hersteller', width: 2, source: { tableId: FZ }, measure: { fn: 'sum', fieldId: 'fld_7p1x5m8q2c' }, groupBy: { fieldId: 'fld_3n9v0r2k1a' }, limit: 8 },
        { id: 'wdg_kaeufe00001', type: 'line', title: 'Käufe je Monat (Kaufpreis)', width: 4, source: { tableId: FZ }, measure: { fn: 'sum', fieldId: 'fld_7p1x5m8q2c' }, groupBy: { fieldId: 'fld_1w3e5r7t9y', bucket: 'month' }, limit: 24 },
      ],
    },
  ];
  def.navigation = { items: [{ id: 'nav_uebersicht1', label: 'Übersicht', target: { type: 'dashboard', id: 'dsh_uebersicht01' } }, ...(def.navigation?.items ?? [])] };
  return def;
}
