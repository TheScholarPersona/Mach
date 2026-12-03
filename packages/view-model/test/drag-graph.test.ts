import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { FieldDef } from '@forge/definition';
import { canDrag, datePatch, daysBetween, recordGraph, rendererOf, shiftDateValue, type RecordLike } from '../src/index.ts';

const f = (id: string, type: string, label = id): FieldDef => ({ id, key: id, label, type }) as FieldDef;
const START = f('fld_start00001', 'date', 'Beginn');
const END = f('fld_ende000001', 'date', 'Ende');
const AT = f('fld_zeit000001', 'datetime', 'Termin');
const rec = (id: string, values: RecordLike['values']): RecordLike => ({ id, version: 1, values });

describe('Ziehen in Kalender und Zeitleiste (Stufe V1)', () => {
  it('verschiebt Datum und Zeitpunkt um ganze Tage – über Monats- und Jahresgrenzen, Uhrzeit bleibt', () => {
    expect(shiftDateValue('2026-01-30', 'date', 3)).toBe('2026-02-02');
    expect(shiftDateValue('2026-12-31', 'date', 1)).toBe('2027-01-01');
    expect(shiftDateValue('2024-03-01', 'date', -1)).toBe('2024-02-29');
    expect(shiftDateValue('2026-05-04T13:45:00.000Z', 'datetime', -2)).toBe('2026-05-02T13:45:00.000Z');
    expect(shiftDateValue(null, 'date', 1)).toBeNull();
    expect(shiftDateValue('kein Datum', 'date', 1)).toBeNull();
    expect(daysBetween('2026-02-27', '2026-03-02')).toBe(3);
  });

  it('ganzer Eintrag: Beginn und Ende gleich weit; nur Ende: nie vor den Beginn; Systemfelder und leere Werte nicht ziehbar', () => {
    const r = rec('rec_a', { [START.id]: '2026-06-10', [END.id]: '2026-06-12' });
    expect(datePatch(r, START, END, 5, 5)).toEqual({ [START.id]: '2026-06-15', [END.id]: '2026-06-17' });
    expect(datePatch(r, START, END, 0, 3)).toEqual({ [END.id]: '2026-06-15' });
    expect(datePatch(r, START, END, 0, -9)).toEqual({ [END.id]: '2026-06-10' });
    expect(datePatch(r, START, END, 0, 0)).toBeNull();
    // ohne Ende: nur der Beginn
    expect(datePatch(rec('rec_b', { [START.id]: '2026-06-10' }), START, END, -1, -1)).toEqual({ [START.id]: '2026-06-09' });
    expect(datePatch(rec('rec_c', { [AT.id]: '2026-06-10T08:00:00.000Z' }), AT, undefined, 1, 1)).toEqual({ [AT.id]: '2026-06-11T08:00:00.000Z' });
    expect(canDrag(f('fld_erstellt01', 'created_at'), undefined, rec('rec_d', { fld_erstellt01: '2026-06-10T08:00:00.000Z' }))).toBe(false);
    expect(datePatch(rec('rec_e', {}), START, END, 1, 1)).toBeNull();
  });

  it('Eigenschaft: Verschieben um d und zurück um −d ergibt den Ausgangswert; die Dauer bleibt gleich', () => {
    const day = fc.integer({ min: 0, max: 20_000 }).map((n) => new Date(Date.UTC(2000, 0, 1) + n * 86_400_000).toISOString().slice(0, 10));
    fc.assert(
      fc.property(day, fc.integer({ min: 0, max: 60 }), fc.integer({ min: -400, max: 400 }), (s, len, d) => {
        const e = shiftDateValue(s, 'date', len)!;
        const r = rec('rec_p', { [START.id]: s, [END.id]: e });
        const p = datePatch(r, START, END, d, d);
        if (d === 0) return p === null;
        const s2 = p![START.id]!;
        const e2 = p![END.id]!;
        return daysBetween(s2, e2) === len && shiftDateValue(s2, 'date', -d) === s && shiftDateValue(e2, 'date', -d) === e;
      }),
    );
  });
});

describe('Graph-Ansicht einer Tabelle (Stufe V1)', () => {
  const NAME = f('fld_name000001', 'text', 'Name');
  const HALTER = f('fld_halter0001', 'reference', 'Halter');
  const CHEF = f('fld_chef000001', 'reference', 'Vorgesetzt');
  const refs = [
    { field: HALTER, targetTableId: 'tbl_halter0001' },
    { field: CHEF, targetTableId: 'tbl_eigen00001' },
  ];
  const title = (r: RecordLike) => String(r.values[NAME.id] ?? '');

  it('Einträge, Ziele anderer Tabellen je einmal, Verbindungen innerhalb der Tabelle direkt', () => {
    const records = [
      rec('rec_1', { [NAME.id]: 'A', [HALTER.id]: 'rec_h1', [CHEF.id]: 'rec_2' }),
      rec('rec_2', { [NAME.id]: 'B', [HALTER.id]: 'rec_h1' }),
      rec('rec_3', { [NAME.id]: 'C', [CHEF.id]: 'rec_fehlt' }),
    ];
    const g = recordGraph({ records, primary: NAME, references: refs, ownTableId: 'tbl_eigen00001', labels: { [HALTER.id]: { rec_h1: 'Erika' } }, title });
    expect(g.nodes.map((n) => [n.label, n.own])).toEqual([['A', true], ['B', true], ['C', true], ['Erika', false]]);
    expect(g.edges.map((e) => [g.nodes[e.from]!.label, g.nodes[e.to]!.label, e.label])).toEqual([
      ['A', 'Erika', 'Halter'],
      ['A', 'B', 'Vorgesetzt'],
      ['B', 'Erika', 'Halter'],
    ]);
    expect(g.points).toHaveLength(4);
    expect(rendererOf('graph')).toBe('graph');
  });

  it('Eigenschaft: jede Kante verbindet zwei vorhandene, verschiedene Knoten; jeder Eintrag ist genau ein Knoten', () => {
    const ids = ['rec_1', 'rec_2', 'rec_3', 'rec_4', 'rec_x', 'rec_y'];
    const arb = fc.array(fc.record({ h: fc.option(fc.constantFrom(...ids)), c: fc.option(fc.constantFrom(...ids)) }), { maxLength: 4 });
    fc.assert(
      fc.property(arb, (rows) => {
        const records = rows.map((x, i) => rec(ids[i]!, { [NAME.id]: `N${i}`, [HALTER.id]: x.h, [CHEF.id]: x.c }));
        const g = recordGraph({ records, primary: NAME, references: refs, ownTableId: 'tbl_eigen00001', labels: {}, title, size: 400 });
        const own = g.nodes.filter((n) => n.own).map((n) => n.id);
        return (
          own.length === records.length &&
          new Set(g.nodes.map((n) => n.id)).size === g.nodes.length &&
          g.points.length === g.nodes.length &&
          g.edges.every((e) => e.from !== e.to && g.nodes[e.from] && g.nodes[e.to])
        );
      }),
    );
  });
});
