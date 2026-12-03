import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { parseDecimal, unwrap } from '@forge/foundation';
import type { AppDefinition } from '@forge/definition';
import { checkFormula, evaluateFormula, parseFormula, toText, type FVal, type FormulaEnv } from '../src/index.ts';
import { criterion } from '../src/criteria.ts';

const def: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
const ha = def.tables[1]!;
const REL = 'rel_5g7h9j1k3l';
const KZ = 'fld_9b1n3m5k7j';
const HERST = 'fld_3n9v0r2k1a';
const PREIS = 'fld_7p1x5m8q2c';
const n = (s: string): FVal => {
  const scale = s.includes('.') ? s.length - s.indexOf('.') - 1 : 0;
  return { k: 'num', u: unwrap(parseDecimal(s, scale)), s: scale };
};
const t = (v: string): FVal => ({ k: 'text', v });
// Drei Fahrzeuge eines Halters (gleiche Reihenfolge in allen Listen)
const cars: Record<string, FVal[]> = { [KZ]: [t('M-A 1'), t('M-B 2'), t('M-C 3')], [HERST]: [t('VW'), t('vw'), null], [PREIS]: [n('100.50'), n('200'), n('50')] };
const env: FormulaEnv = { value: () => null, lookup: () => null, aggregate: (rel, f) => (rel === REL ? (cars[f] ?? []) : []), direction: (rel) => (rel === REL ? 'aggregate' : undefined), today: '2026-12-01' };
const run = (src: string) => {
  const ast = unwrap(parseFormula(src, { def, table: ha }));
  const r = evaluateFormula(ast, env);
  return r.ok ? toText(r.value) : r.code;
};

describe('COUNTIF/SUMIF über Verknüpfungen (Lücke aus Stufe J)', () => {
  it('zählt und summiert nach Kriterium; Text ohne Groß/klein; deutsche Namen', () => {
    expect(run('COUNTIF([Fahrzeuge].[Hersteller]; "VW")')).toBe('2');
    expect(run('COUNTIF([Fahrzeuge].[Hersteller]; "<>VW")')).toBe('1'); // leerer Hersteller zählt als „ungleich“
    expect(run('COUNTIF([Fahrzeuge].[Hersteller]; "")')).toBe('1');
    expect(run('COUNTIF([Fahrzeuge].[Hersteller]; "<>")')).toBe('2');
    expect(run('COUNTIF([Fahrzeuge].[Kaufpreis]; ">=100")')).toBe('2');
    expect(run('ZÄHLENWENN([Fahrzeuge].[Kaufpreis]; "<100,5")')).toBe('1');
    expect(run('SUMIF([Fahrzeuge].[Hersteller]; "vw"; [Fahrzeuge].[Kaufpreis])')).toBe('300.5');
    expect(run('SUMMEWENN([Fahrzeuge].[Kaufpreis]; ">60")')).toBe('300.5');
    expect(run('COUNTIF([Fahrzeuge].[Kaufpreis]; 200)')).toBe('1');
  });

  it('Typprüfung: Liste nur in Aggregaten; SUMIF braucht dieselbe Verknüpfung und ein Zahlenfeld', () => {
    const issues = (src: string) => checkFormula(unwrap(parseFormula(src, { def, table: ha })), def, ha, 'integer', '').map((i) => i.code);
    expect(issues('COUNTIF([Fahrzeuge].[Hersteller]; "VW")')).toEqual([]);
    expect(issues('SUMIF([Fahrzeuge].[Hersteller]; "VW"; [Fahrzeuge].[Kennzeichen])')).toContain('formula.type');
    expect(issues('SUMIF([Fahrzeuge].[Hersteller]; "VW"; 5)')).toContain('formula.sumif_lists');
  });

  it('Kriterien: Datum, Ja/Nein, leer', () => {
    const d = (v: string): FVal => ({ k: 'date', v });
    expect(criterion(t('<2026-12-01'))(d('2026-11-30'))).toBe(true);
    expect(criterion(t('<2026-12-01'))(d('2026-12-01'))).toBe(false);
    expect(criterion(t('WAHR'))({ k: 'bool', v: true })).toBe(true);
    expect(criterion({ k: 'bool', v: false })({ k: 'bool', v: true })).toBe(false);
    expect(criterion(null)(null)).toBe(true);
    expect(criterion(t('>'))(n('5'))).toBe(false);
  });

  it('Eigenschaft: „=x“ und „<>x“ teilen jede Liste vollständig auf', () => {
    const val = fc.oneof(fc.constant(null), fc.integer({ min: -50, max: 50 }).map((i) => n(String(i))), fc.constantFrom('a', 'B', 'b', '').map(t));
    fc.assert(
      fc.property(fc.array(val, { maxLength: 30 }), fc.constantFrom('a', 'b', '3', '-7', 'x'), (xs, c) => {
        const eq = xs.filter(criterion(t(`=${c}`))).length;
        const ne = xs.filter(criterion(t(`<>${c}`))).length;
        expect(eq + ne).toBe(xs.length);
      }),
    );
  });
});
