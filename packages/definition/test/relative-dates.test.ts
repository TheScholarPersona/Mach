import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { addDaysIso, evaluateFilter, hasRelativeDates, isRelativeDate, relativeDateLabel, resolveRelativeDates, validateDefinition, type AppDefinition, type Filter } from '../src/index.ts';

const base = (): AppDefinition => JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
const KAUF = 'fld_1w3e5r7t9y'; // Datum
const KZ = 'fld_9b1n3m5k7j'; // Text
const withViewFilter = (filter: Filter) => {
  const d = base();
  d.views = [...(d.views ?? []), { id: 'viw_relativ0001', tableId: d.tables[0]!.id, name: 'Relativ', type: 'table', config: { filter } }];
  return validateDefinition(d).issues.filter((i) => i.severity === 'error').map((i) => i.code);
};

describe('Relative Datumsfilter (ADR-0034)', () => {
  it('Form und Prüfung: nur Datumsfelder, nur Vergleiche, ganze Tage', () => {
    expect(isRelativeDate({ rel: 'today' })).toBe(true);
    expect(isRelativeDate({ rel: 'today', days: -7 })).toBe(true);
    expect(isRelativeDate({ rel: 'today', days: 1.5 })).toBe(false);
    expect(isRelativeDate({ rel: 'now' })).toBe(false);
    expect(isRelativeDate({ rel: 'today', x: 1 })).toBe(false);
    expect(withViewFilter({ op: 'lt', field: KAUF, value: { rel: 'today' } })).toEqual([]);
    expect(withViewFilter({ op: 'gte', field: KAUF, value: { rel: 'today', days: -30 } })).toEqual([]);
    expect(withViewFilter({ op: 'eq', field: KZ, value: { rel: 'today' } })).toContain('filter.relative_type');
    expect(withViewFilter({ op: 'in', field: KAUF, value: [{ rel: 'today' }] })).not.toEqual([]);
    expect(withViewFilter({ op: 'lt', field: KAUF, value: { rel: 'gestern' } })).toContain('filter.relative');
  });

  it('Auflösung gegen heute (auch über Monats-/Jahresgrenzen) und Anzeige', () => {
    const f: Filter = { op: 'and', args: [{ op: 'lt', field: KAUF, value: { rel: 'today' } }, { op: 'not', arg: { op: 'gte', field: KAUF, value: { rel: 'today', days: -40 } } }, { op: 'eq', field: KZ, value: 'M' }] };
    expect(hasRelativeDates(f)).toBe(true);
    expect(resolveRelativeDates(f, '2027-01-05')).toEqual({ op: 'and', args: [{ op: 'lt', field: KAUF, value: '2027-01-05' }, { op: 'not', arg: { op: 'gte', field: KAUF, value: '2026-11-26' } }, { op: 'eq', field: KZ, value: 'M' }] });
    expect(hasRelativeDates(resolveRelativeDates(f, '2027-01-05'))).toBe(false);
    expect(addDaysIso('2028-02-28', 1)).toBe('2028-02-29');
    expect([relativeDateLabel({ rel: 'today' }), relativeDateLabel({ rel: 'today', days: -1 }), relativeDateLabel({ rel: 'today', days: 14 })]).toEqual(['heute', 'gestern', 'heute + 14 Tage']);
  });

  it('Eigenschaft: Auswertung mit relativem Wert = Auswertung mit aufgelöstem Wert', () => {
    const day = fc.integer({ min: 0, max: 3000 }).map((n) => addDaysIso('2024-01-01', n));
    fc.assert(
      fc.property(day, day, fc.integer({ min: -400, max: 400 }), fc.constantFrom('eq', 'neq', 'lt', 'lte', 'gt', 'gte'), (today, value, days, op) => {
        const rel: Filter = { op: op as 'lt', field: KAUF, value: { rel: 'today', days } };
        const ctx = { valueOf: () => value, specOf: () => ({ type: 'date' as const }), today };
        expect(evaluateFilter(rel, ctx)).toBe(evaluateFilter(resolveRelativeDates(rel, today), ctx));
      }),
    );
  });
});
