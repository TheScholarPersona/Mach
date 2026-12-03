import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { dayLabel, groupTimeline, localDayKey } from '../src/index.ts';

const ev = (at: string, kind: string, recordId: string | null, fields: string[] = []) => ({ at, kind, tableId: recordId ? 'tbl_a' : null, recordId, fields: fields.map((id) => ({ id, label: id.toUpperCase() })) });
const NOW = Date.parse('2026-11-30T15:00:00Z');

describe('Zeitstrahl (Stufe G2)', () => {
  it('Tage in lokaler Zeit; Heute/Gestern/Datum', () => {
    expect(localDayKey(Date.parse('2026-11-29T23:30:00Z'), -60)).toBe('2026-11-30'); // MEZ: schon der 30.
    expect(dayLabel('2026-11-30', NOW, -60)).toBe('Heute');
    expect(dayLabel('2026-11-29', NOW, -60)).toBe('Gestern');
    expect(dayLabel('2026-11-24', NOW, -60)).toBe('Dienstag, 24. November 2026');
    expect(dayLabel('2026-01-01', Date.parse('2026-01-02T08:00:00Z'), 0)).toBe('Gestern'); // über Jahreswechsel
    expect(dayLabel('2025-12-31', Date.parse('2026-01-01T08:00:00Z'), 0)).toBe('Gestern');
  });

  it('kurz aufeinander folgende Änderungen desselben Eintrags werden zusammengefasst, sonst nicht', () => {
    const days = groupTimeline(
      [
        ev('2026-11-30T14:50:00Z', 'record.update', 'r1', ['b']),
        ev('2026-11-30T14:40:00Z', 'record.update', 'r1', ['a', 'b']),
        ev('2026-11-30T14:30:00Z', 'record.update', 'r1', ['c']),
        ev('2026-11-30T13:00:00Z', 'record.update', 'r1', ['d']), // > 30 min nach Gruppenbeginn
        ev('2026-11-30T12:59:00Z', 'record.insert', 'r1', ['a']),
        ev('2026-11-30T10:00:00Z', 'definition.publish', null),
        ev('2026-11-29T22:00:00Z', 'record.update', 'r2', ['a']),
      ],
      NOW,
      -60,
    );
    expect(days.map((d) => [d.label, d.entries.length])).toEqual([['Heute', 4], ['Gestern', 1]]);
    const first = days[0]!.entries[0]!;
    expect([first.count, first.fields.map((f) => f.id), first.firstAt]).toEqual([3, ['b', 'a', 'c'], '2026-11-30T14:30:00Z']);
    expect(days[0]!.entries.map((e) => e.kind)).toEqual(['record.update', 'record.update', 'record.insert', 'definition.publish']);
  });

  it('Eigenschaft: keine Änderung geht verloren (Summe der Zähler = Zahl der Einträge), Tage absteigend', () => {
    const arb = fc.array(fc.record({ t: fc.integer({ min: 0, max: 10 * 86_400_000 }), k: fc.constantFrom('record.update', 'record.insert', 'record.delete'), r: fc.constantFrom('r1', 'r2', null) }), { maxLength: 80 });
    fc.assert(
      fc.property(arb, fc.integer({ min: -720, max: 720 }), (xs, tz) => {
        const items = xs.map((x) => ev(new Date(Date.parse('2026-11-01T00:00:00Z') + x.t).toISOString(), x.k, x.r)).sort((a, b) => b.at.localeCompare(a.at));
        const days = groupTimeline(items, NOW, tz);
        expect(days.reduce((n, d) => n + d.entries.reduce((m, e) => m + e.count, 0), 0)).toBe(items.length);
        for (let i = 1; i < days.length; i++) expect(days[i - 1]!.key > days[i]!.key).toBe(true);
      }),
    );
  });
});
