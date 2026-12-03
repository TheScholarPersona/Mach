import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import type { AppDefinition, FieldDef } from '@forge/definition';
import { calendarMonth, dayOf, kanbanColumns, neighbourColumn, rangeFilter, rendererOf, timelineLayout, timelineMonths, viewFields, viewQuery, type RecordLike } from '../src/index.ts';

const def: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
const fz = def.tables[0]!;
const fld = (id: string) => fz.fields.find((f) => f.id === id)!;
const KRAFT = fld('fld_5t7y9u1i3o');
const KAUF = fld('fld_1w3e5r7t9y');
const rec = (id: string, values: RecordLike['values']): RecordLike => ({ id, version: 1, values });

describe('Abfrage aus Ansicht', () => {
  it('kombiniert Ansichtsfilter, Zusatzfilter und Sortierung', () => {
    const v = def.views!.find((x) => x.id === 'viw_5y7u9i1o3p')!;
    const q = viewQuery(fz, v, { extraWhere: { op: 'is_not_empty', field: KAUF.id } });
    expect(q.where).toEqual({ op: 'and', args: [v.config!.filter, { op: 'is_not_empty', field: KAUF.id }] });
    expect(q.orderBy).toEqual([{ fieldId: 'fld_0q4w6e8r1t', dir: 'desc' }]);
    expect(viewQuery(fz, v, { sort: { fieldId: 'fld_3n9v0r2k1a', dir: 'asc' } }).orderBy).toEqual([{ fieldId: 'fld_3n9v0r2k1a', dir: 'asc' }]);
    // Formeln sind nicht sortierbar → Rückfall auf die Ansicht
    expect(viewQuery(fz, v, { sort: { fieldId: 'fld_4d6f8g0h2j', dir: 'asc' } }).orderBy[0]!.fieldId).toBe('fld_0q4w6e8r1t');
    expect(viewQuery(fz, undefined)).toEqual({ orderBy: [{ fieldId: fz.primaryFieldId, dir: 'asc' }] });
  });

  it('Spalten aus der Ansicht, sonst die ersten Felder', () => {
    const v = def.views![0]!;
    expect(viewFields(fz, v, () => true).map((f) => f.id)).toEqual(v.config!.columns!.map((c) => c.fieldId));
    expect(viewFields(fz, undefined, (f) => f.type === 'text', 2).map((f) => f.label)).toEqual(['Kennzeichen', 'Hersteller']);
    expect(rendererOf('cards')).toBe('gallery');
    expect(rendererOf('pivot')).toBe('table');
  });
});

describe('Kanban', () => {
  it('Spalten in Definitionsreihenfolge, „Ohne“ für leere Werte, archivierte nur wenn belegt', () => {
    const f: FieldDef = { ...KRAFT, options: { choices: [...KRAFT.options!.choices!, { id: 'opt_alt', label: 'Gas', archived: true }] } };
    const cols = kanbanColumns(f, [rec('a', { [f.id]: 'opt_diesel0001' }), rec('b', { [f.id]: null }), rec('c', { [f.id]: 'opt_alt' })]);
    expect(cols.map((c) => `${c.label}:${c.records.length}`)).toEqual(['Ohne:1', 'Benzin:0', 'Diesel:1', 'Elektro:0', ...cols.slice(4).map((c) => `${c.label}:${c.records.length}`)]);
    expect(cols.at(-1)!.label).toBe('Gas (archiviert)');
    expect(neighbourColumn(cols, 'opt_benzin0001', 1)?.key).toBe('opt_diesel0001');
    expect(neighbourColumn(cols, null, -1)).toBeUndefined();
  });

  it('Eigenschaft: jeder Datensatz landet in genau einer Spalte', () => {
    const ids = [...KRAFT.options!.choices!.map((c) => c.id), null, 'opt_unbekannt'];
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...ids), { maxLength: 40 }), (vals) => {
        const records = vals.map((v, i) => rec(`r${i}`, { [KRAFT.id]: v }));
        const cols = kanbanColumns(KRAFT, records);
        const seen = cols.flatMap((c) => c.records.map((r) => r.id)).sort();
        return JSON.stringify(seen) === JSON.stringify(records.map((r) => r.id).sort());
      }),
    );
  });
});

describe('Kalender', () => {
  it('Monatsraster ab Montag, sechs Wochen, mehrtägige Einträge', () => {
    const end: FieldDef = { id: 'fld_ende', key: 'ende', label: 'Ende', type: 'date' };
    const m = calendarMonth(2026, 11, [rec('a', { [KAUF.id]: '2026-11-30', fld_ende: '2026-12-02' }), rec('b', { [KAUF.id]: '2026-11-03' })], KAUF, end, '2026-11-30');
    expect(m.first).toBe('2026-10-26'); // 1.11.2026 ist ein Sonntag
    expect(m.weeks).toHaveLength(6);
    expect(m.weeks.flat().filter((d) => d.records.some((r) => r.id === 'a')).map((d) => d.day)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02']);
    expect(m.weeks.flat().find((d) => d.isToday)?.day).toBe('2026-11-30');
    expect(m.weeks[0]![0]!.inMonth).toBe(false);
  });

  it('Zeitpunkte werden in der lokalen Zeitzone einem Tag zugeordnet', () => {
    expect(dayOf('2026-11-30T23:30:00.000Z', 'datetime', -60)).toBe('2026-12-01'); // Berlin (UTC+1)
    expect(dayOf('2026-11-30T23:30:00.000Z', 'datetime', 0)).toBe('2026-11-30');
    expect(dayOf('2026-11-30', 'date', -600)).toBe('2026-11-30');
  });

  it('Bereichsfilter', () => {
    expect(rangeFilter(KAUF, undefined, '2026-11-01', '2026-11-30')).toEqual({
      op: 'and',
      args: [
        { op: 'gte', field: KAUF.id, value: '2026-11-01' },
        { op: 'lte', field: KAUF.id, value: '2026-11-30' },
      ],
    });
  });
});

describe('Zeitleiste', () => {
  it('Balken in Prozent, abgeschnitten am Rand, sortiert', () => {
    const end: FieldDef = { id: 'fld_ende', key: 'ende', label: 'Ende', type: 'date' };
    const items = timelineLayout(
      [rec('b', { [KAUF.id]: '2026-11-11', fld_ende: '2026-11-20' }), rec('a', { [KAUF.id]: '2026-10-20', fld_ende: '2026-11-05' }), rec('x', { [KAUF.id]: '2027-01-01' }), rec('n', {})],
      KAUF,
      end,
      '2026-11-01',
      '2026-11-30',
    );
    expect(items.map((i) => i.record.id)).toEqual(['a', 'b']);
    expect(items[0]).toMatchObject({ left: 0, clippedStart: true, clippedEnd: false });
    expect(items[0]!.width).toBeCloseTo((5 / 30) * 100);
    expect(items[1]!.left).toBeCloseTo((10 / 30) * 100);
    expect(items[1]!.width).toBeCloseTo((10 / 30) * 100);
    expect(timelineMonths('2026-11-15', '2027-01-14').map((m) => m.label)).toEqual(['2026-11', '2026-12', '2027-01']);
  });
});
