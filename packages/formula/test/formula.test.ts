import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { formatDecimal, parseDecimal, unwrap } from '@forge/foundation';
import type { AppDefinition, FormulaNode } from '@forge/definition';
import { checkDefinitionFormulas, checkFormula, evaluateFormula, fromFieldValue, parseFormula, printFormula, resultSpec, toFieldValue, toText, type FVal, type FormulaEnv } from '../src/index.ts';

const def: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
const fz = def.tables[0]!;
const ha = def.tables[1]!;
const schema = { def, table: fz };
const REL = 'rel_5g7h9j1k3l';

/** Testumgebung: Werte der Felder als Formelwerte. */
const env = (values: Record<string, FVal>, extra: Partial<FormulaEnv> = {}): FormulaEnv => ({
  value: (id) => values[id] ?? null,
  lookup: () => null,
  aggregate: () => [],
  direction: (rel) => (rel === REL ? 'lookup' : undefined),
  today: '2026-11-30',
  ...extra,
});
const n = (s: string): FVal => {
  const scale = s.includes('.') ? s.length - s.indexOf('.') - 1 : 0;
  return { k: 'num', u: unwrap(parseDecimal(s, scale)), s: scale };
};
const run = (src: string, values: Record<string, FVal> = {}, e: Partial<FormulaEnv> = {}, sch = schema) => {
  const ast = unwrap(parseFormula(src, sch));
  const r = evaluateFormula(ast, env(values, e));
  return r.ok ? toText(r.value) : r.code;
};

describe('Parser und Druck', () => {
  it('löst Feldbezeichnungen in IDs auf und druckt mit aktuellen Bezeichnungen', () => {
    const ast = unwrap(parseFormula('IF([Kilometerstand] > 0; [Kaufpreis] / [kilometerstand]; BLANK())', schema));
    expect(ast).toEqual({
      fn: 'IF',
      args: [
        { op: '>', args: [{ field: 'fld_0q4w6e8r1t' }, { lit: '0', kind: 'decimal' }] },
        { op: '/', args: [{ field: 'fld_7p1x5m8q2c' }, { field: 'fld_0q4w6e8r1t' }] },
        { fn: 'BLANK', args: [] },
      ],
    });
    const renamed = structuredClone(def);
    renamed.tables[0]!.fields.find((f) => f.id === 'fld_0q4w6e8r1t')!.label = 'km-Stand';
    expect(printFormula(ast, { def: renamed, table: renamed.tables[0]! })).toBe('IF([km-Stand] > 0; [Kaufpreis] / [km-Stand]; BLANK())');
  });

  it('versteht Verknüpfungen, deutsche Aliasse und meldet Fehler mit Position', () => {
    expect(unwrap(parseFormula('[Halter].[Name]', schema))).toEqual({ field: 'fld_7c9v1b3n5m', via: REL });
    expect(unwrap(parseFormula('WENN(WAHR; 1; 2)', schema))).toEqual({ fn: 'IF', args: [{ lit: true }, { lit: '1', kind: 'decimal' }, { lit: '2', kind: 'decimal' }] });
    const bad = parseFormula('[Kaufpreis] * [Gibtsnicht]', schema);
    expect(!bad.ok && bad.error.message).toMatch(/Feld „Gibtsnicht“ .*Position 15/);
    expect(parseFormula('1 +', schema).ok).toBe(false);
    expect(parseFormula('1 < 2 < 3', schema).ok).toBe(false);
    expect(parseFormula('alert(1)', schema).ok).toBe(true); // syntaktisch ein Funktionsaufruf …
    expect(checkFormula(unwrap(parseFormula('alert(1)', schema)), def, fz, 'text', '/')[0]?.code).toBe('formula.function'); // … aber unbekannt
  });

  it('Eigenschaft: parse(print(ast)) ergibt denselben AST', () => {
    const fields = ['Kaufpreis', 'Kilometerstand', 'Hersteller'];
    const leaf = fc.oneof(
      fc.integer({ min: 0, max: 10_000 }).map((i) => String(i)),
      fc.constantFrom(...fields).map((f) => `[${f}]`),
      fc.string({ maxLength: 6 }).map((s) => `"${s.replace(/"/g, '""')}"`),
    );
    const expr: fc.Arbitrary<string> = fc.letrec((tie) => ({
      e: fc.oneof(
        { depthIdentifier: 'e', maxDepth: 4 },
        leaf,
        fc.tuple(tie('e') as fc.Arbitrary<string>, fc.constantFrom('+', '-', '*', '/', '&'), tie('e') as fc.Arbitrary<string>).map(([a, o, b]) => `(${a} ${o} ${b})`),
        fc.tuple(fc.constantFrom('SUM', 'ROUND', 'CONCAT', 'IF'), fc.array(tie('e') as fc.Arbitrary<string>, { minLength: 1, maxLength: 3 })).map(([f, a]) => `${f}(${a.join('; ')})`),
      ),
    })).e;
    fc.assert(
      fc.property(expr, (src) => {
        const a = parseFormula(src, schema);
        if (!a.ok) return true;
        const b = parseFormula(printFormula(a.value, schema), schema);
        return b.ok && JSON.stringify(b.value) === JSON.stringify(a.value);
      }),
    );
  });
});

describe('Exakte Arithmetik', () => {
  it('0,1 + 0,2 = 0,3 und 1/3·3 rundet korrekt', () => {
    expect(run('0.1 + 0.2')).toBe('0.3');
    expect(run('ROUND(1 / 3 * 3; 2)')).toBe('1');
    expect(run('10 / 4')).toBe('2.5');
    expect(run('-[Kaufpreis] * 2', { fld_7p1x5m8q2c: n('1234.56') })).toBe('-2469.12');
  });

  it('Eigenschaft: Addition und Multiplikation sind exakt', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: -(10n ** 8n), max: 10n ** 8n }), fc.bigInt({ min: -(10n ** 8n), max: 10n ** 8n }), (a, b) => {
        const x = formatDecimal(a, 2);
        const y = formatDecimal(b, 3);
        const sum = run(`${x} + ${y}`.replace(/\+ -/, '- '));
        const prod = run(`(${x}) * (${y})`.replace(/\(-/g, '(0-'));
        const expSum = unwrap(parseDecimal(formatDecimal(a * 10n + b, 3), 3));
        return unwrap(parseDecimal(sum, 3)) === expSum && unwrap(parseDecimal(prod, 5)) === a * b;
      }),
    );
  });

  it('Fehlerwerte statt Ausnahmen', () => {
    expect(run('1 / 0')).toBe('#DIV/0!');
    expect(run('"a" + 1')).toBe('#TYP!');
    expect(run('[Kaufpreis] / [Kilometerstand]', { fld_7p1x5m8q2c: n('100') })).toBe(''); // leer breitet sich aus
  });

  it('Schrittlimit verhindert Endlosrechnung', () => {
    let src = '1';
    for (let i = 0; i < 400; i++) src = `SUM(${src}; ${src.length < 2000 ? src : '1'})`;
    const ast = parseFormula(src.slice(0, 3999), schema);
    if (ast.ok) {
      const r = evaluateFormula(ast.value, env({}));
      expect(r.ok || r.code === '#LIMIT!').toBe(true);
    }
  });
});

describe('Text, Logik, Datum', () => {
  it('Funktionen', () => {
    expect(run('[Hersteller] & " " & UPPER([Modell])', { fld_3n9v0r2k1a: { k: 'text', v: 'VW' }, fld_6h8j0k2l4z: { k: 'text', v: 'golf' } })).toBe('VW GOLF');
    expect(run('IF(AND([Kilometerstand] >= 100000; NOT(ISBLANK([Hersteller]))); "Vielfahrer"; "normal")', { fld_0q4w6e8r1t: n('163400'), fld_3n9v0r2k1a: { k: 'text', v: 'BMW' } })).toBe('Vielfahrer');
    expect(run('DAYS(TODAY(); [Kaufdatum])', { fld_1w3e5r7t9y: { k: 'date', v: '2026-11-01' } })).toBe('29');
    expect(run('DATEADD([Kaufdatum]; 31)', { fld_1w3e5r7t9y: { k: 'date', v: '2024-02-01' } })).toBe('2024-03-03');
    expect(run('YEAR([Kaufdatum])', { fld_1w3e5r7t9y: { k: 'date', v: '2021-04-15' } })).toBe('2021');
  });
});

describe('Verknüpfungen', () => {
  it('Lookup über n:1 und Aggregation über die Rückwärtsseite', () => {
    expect(run('"Halter: " & [Halter].[Name]', {}, { lookup: (rel, f) => (rel === REL && f === 'fld_7c9v1b3n5m' ? { k: 'text', v: 'Erika' } : null) })).toBe('Halter: Erika');
    const hs = { def, table: ha };
    const agg = { direction: () => 'aggregate' as const, aggregate: () => [n('100.50'), null, n('20')] };
    expect(run('SUM([Fahrzeuge].[Kaufpreis])', {}, agg, hs)).toBe('120.5');
    expect(run('COUNT([Fahrzeuge].[Kaufpreis])', {}, agg, hs)).toBe('2');
    expect(run('AVERAGE([Fahrzeuge].[Kaufpreis])', {}, agg, hs)).toBe('60.25');
    expect(run('[Fahrzeuge].[Kaufpreis] + 1', {}, agg, hs)).toBe('#TYP!');
    expect(checkFormula(unwrap(parseFormula('[Fahrzeuge].[Kaufpreis] + 1', hs)), def, ha, 'decimal', '/').map((i) => i.code)).toContain('formula.list');
  });
});

describe('Ergebnistypen', () => {
  it('rundet auf die Skala des Ergebnistyps und prüft Typen', () => {
    const cur = resultSpec({ resultType: 'currency', currency: 'EUR', scale: 2 });
    expect(unwrap(toFieldValue(n('2.345'), cur))).toBe(235n);
    expect(unwrap(toFieldValue(n('7.6'), resultSpec({ resultType: 'integer' })))).toBe(8);
    expect(toFieldValue({ k: 'text', v: 'x' }, cur).ok).toBe(false);
    expect(fromFieldValue(12345n, { type: 'currency', options: { currency: 'EUR', scale: 2 } })).toEqual({ k: 'num', u: 12345n, s: 2 });
    expect(checkFormula(unwrap(parseFormula('"a" & "b"', schema)), def, fz, 'currency', '/').map((i) => i.code)).toEqual(['formula.result_type']);
    expect(checkFormula(unwrap(parseFormula('IF(TRUE; 1; "x")', schema)), def, fz, 'decimal', '/').map((i) => i.code)).toEqual(['formula.if_types']);
    expect(checkFormula(unwrap(parseFormula('IF(TRUE; 1; BLANK())', schema)), def, fz, 'decimal', '/')).toEqual([]);
  });

  it('die Beispieldefinition ist frei von Formelfehlern; ihr Quelltext ({Feld}, ADR-0014) ergibt dieselbe Formel wie der gespeicherte AST', () => {
    expect(checkDefinitionFormulas(def)).toEqual([]);
    const ff = def.tables[0]!.fields.find((f) => f.type === 'formula')!;
    expect(printFormula(unwrap(parseFormula(ff.options!.expression!.source, schema)), schema)).toBe(printFormula(ff.options!.expression!.ast, schema));
    const ast = def.tables[0]!.fields.find((f) => f.type === 'formula')!.options!.expression!.ast as FormulaNode;
    const r = evaluateFormula(ast, env({ fld_7p1x5m8q2c: n('24999.00'), fld_0q4w6e8r1t: n('48200') }));
    expect(r.ok && unwrap(toFieldValue(r.value, resultSpec({ resultType: 'currency', currency: 'EUR', scale: 2 })))).toBe(52n);
  });
});
