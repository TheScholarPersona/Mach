import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { unwrap } from '@forge/foundation';
import { binaryCompare, type CanonicalValue } from '@forge/field-types';
import { evaluateFilter, type AppDefinition, type Filter } from '@forge/definition';
import { compileQuery, createApp, createRecord, deleteRecord, inWriteTransaction, requireTable, runQuery, type QuerySpec, type RecordData, type TableModel } from '../src/index.ts';
import { ACTOR, freshWorkspace } from './helpers.ts';

/** Testtabelle mit je einem Feld pro filterbarem MVP-Typ. */
const F = { text: 'fld_text000001', int: 'fld_int0000001', dec: 'fld_dec0000001', bool: 'fld_bool000001', date: 'fld_date000001', sel: 'fld_sel0000001', multi: 'fld_multi00001' };
const CH = ['opt_a000000001', 'opt_b000000001', 'opt_c000000001'];
const MH = ['opt_x000000001', 'opt_y000000001', 'opt_z000000001'];
const def: AppDefinition = {
  format: 'forge.app',
  formatVersion: 1,
  app: { id: 'app_query00001', key: 'query', name: 'Query', revision: 1 },
  tables: [
    {
      id: 'tbl_query00001',
      key: 'daten',
      name: 'Daten',
      primaryFieldId: F.text,
      fields: [
        { id: F.text, key: 'text', label: 'Text', type: 'text' },
        { id: F.int, key: 'int', label: 'Int', type: 'integer' },
        { id: F.dec, key: 'dec', label: 'Dec', type: 'decimal', options: { scale: 2 } },
        { id: F.bool, key: 'bool', label: 'Bool', type: 'boolean' },
        { id: F.date, key: 'date', label: 'Datum', type: 'date' },
        // Reihenfolge der Optionen bewusst anders als die ID-Reihenfolge (Sortierung nach Optionsreihenfolge).
        { id: F.sel, key: 'sel', label: 'Sel', type: 'single_select', options: { choices: [{ id: CH[2]!, label: 'C' }, { id: CH[0]!, label: 'A' }, { id: CH[1]!, label: 'B' }] } },
        { id: F.multi, key: 'multi', label: 'Multi', type: 'multi_select', options: { choices: MH.map((id, i) => ({ id, label: `M${i}` })) } },
      ],
    },
  ],
};

// Kleine Wertebereiche, damit Filter oft treffen; Text mit Groß/Klein, Umlauten, Platzhalterzeichen und Emoji.
const textArb = fc.constantFrom('Alpha', 'alpha', 'ALPHA beta', 'Bär', 'bär', '50% Rabatt', 'a_b', 'x\\y', '😀 Smile', '￿');
const vals = {
  [F.text]: fc.option(textArb, { nil: null }),
  [F.int]: fc.option(fc.integer({ min: -3, max: 3 }), { nil: null }),
  [F.dec]: fc.option(fc.bigInt({ min: -300n, max: 300n }), { nil: null }),
  [F.bool]: fc.option(fc.boolean(), { nil: null }),
  [F.date]: fc.option(fc.constantFrom('2024-01-01', '2024-02-29', '2025-12-31'), { nil: null }),
  [F.sel]: fc.option(fc.constantFrom(...CH), { nil: null }),
  [F.multi]: fc.option(fc.subarray(MH, { minLength: 1 }).map((a) => [...a].sort()), { nil: null }),
} as Record<string, fc.Arbitrary<CanonicalValue | null>>;
const recordArb = fc.record(vals);

const jsonOf: Record<string, fc.Arbitrary<unknown>> = {
  [F.text]: textArb,
  [F.int]: fc.integer({ min: -3, max: 3 }),
  [F.dec]: fc.bigInt({ min: -300n, max: 300n }).map((u) => `${u < 0n ? '-' : ''}${(u < 0n ? -u : u) / 100n}.${String((u < 0n ? -u : u) % 100n).padStart(2, '0')}`),
  [F.bool]: fc.boolean(),
  [F.date]: fc.constantFrom('2024-01-01', '2024-02-29', '2025-12-31'),
  [F.sel]: fc.constantFrom(...CH),
};
const ordered = [F.int, F.dec, F.date];
const leafArb: fc.Arbitrary<Filter> = fc.oneof(
  fc.record({ op: fc.constantFrom('eq', 'neq', 'lt', 'lte', 'gt', 'gte'), field: fc.constantFrom(...ordered) }).chain((l) => jsonOf[l.field]!.map((value) => ({ ...l, value }) as Filter)),
  fc.record({ op: fc.constantFrom('eq', 'neq'), field: fc.constantFrom(F.bool, F.sel) }).chain((l) => jsonOf[l.field]!.map((value) => ({ ...l, value }) as Filter)),
  fc.record({ op: fc.constantFrom('in', 'nin'), field: fc.constantFrom(F.int, F.sel, F.text) }).chain((l) => fc.array(jsonOf[l.field]!, { minLength: 1, maxLength: 3 }).map((value) => ({ ...l, value }) as Filter)),
  fc.record({ op: fc.constantFrom('contains', 'starts_with'), field: fc.constant(F.text), value: fc.constantFrom('a', 'A', 'alp', 'ä', 'Ä', '%', '_', '\\', '😀', '') }) as fc.Arbitrary<Filter>,
  fc.record({ op: fc.constantFrom('is_empty', 'is_not_empty'), field: fc.constantFrom(...Object.values(F)) }) as fc.Arbitrary<Filter>,
  fc.record({ op: fc.constantFrom('has_any', 'has_all'), field: fc.constant(F.multi), value: fc.subarray(MH, { minLength: 1 }) }) as fc.Arbitrary<Filter>,
);
const filterArb: fc.Arbitrary<Filter> = fc.letrec((tie) => ({
  node: fc.oneof({ maxDepth: 3, depthIdentifier: 'f' }, leafArb, leafArb, fc.record({ op: fc.constantFrom('and', 'or'), args: fc.array(tie('node') as fc.Arbitrary<Filter>, { maxLength: 3 }) }) as fc.Arbitrary<Filter>, fc.record({ op: fc.constant('not'), arg: tie('node') as fc.Arbitrary<Filter> }) as fc.Arbitrary<Filter>),
})).node;
const orderArb = fc.array(fc.record({ fieldId: fc.constantFrom(F.int, F.dec, F.date, F.text, F.bool, F.sel, F.multi), dir: fc.constantFrom('asc' as const, 'desc' as const) }), { maxLength: 3 });

/** Unabhängige Referenz: Filter über evaluateFilter, Sortierung über compare der Feldtypen (leer = zuletzt, dann ID). */
function reference(tm: TableModel, records: RecordData[], spec: QuerySpec): string[] {
  const specOf = (id: string) => tm.fields.get(id)?.spec;
  const rows = records.filter((r) => !spec.where || evaluateFilter(spec.where, { valueOf: (f) => r.values[f] ?? null, specOf }));
  rows.sort((a, b) => {
    for (const o of spec.orderBy ?? []) {
      const m = tm.fields.get(o.fieldId)!;
      const x = a.values[o.fieldId] ?? null;
      const y = b.values[o.fieldId] ?? null;
      if (x === null && y === null) continue;
      if (x === null) return 1;
      if (y === null) return -1;
      const c = Math.sign(m.module.compare(x, y, m.spec));
      if (c !== 0) return o.dir === 'desc' ? -c : c;
    }
    return binaryCompare(a.id, b.id);
  });
  return rows.map((r) => r.id);
}

describe('Abfragen', () => {
  it('Eigenschaft: SQL-Ergebnis = unabhängige TypeScript-Auswertung (Filter, Sortierung, Leerwerte, Papierkorb)', async () => {
    const ws = await freshWorkspace();
    const { model } = unwrap(await createApp(ws, def, { actor: ACTOR }));
    const tm = requireTable(model, 'tbl_query00001');
    const data = fc.sample(recordArb, { numRuns: 120, seed: 42 });
    const records: RecordData[] = [];
    for (const [i, values] of data.entries()) {
      const r = unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => createRecord(tx, ctx, tm, values)));
      if (i % 10 === 0) unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => deleteRecord(tx, ctx, tm, r.id)));
      else records.push(r);
    }
    await fc.assert(
      fc.asyncProperty(fc.option(filterArb, { nil: undefined }), orderArb, async (where, orderBy) => {
        const spec: QuerySpec = { tableId: tm.table.id, where, orderBy, limit: 10_000 };
        const res = await ws.storage.transaction((tx) => runQuery(tx, tm, spec), 'read');
        const expected = reference(tm, records, spec);
        expect(res.records.map((r) => r.id)).toEqual(expected);
        expect(res.total).toBe(expected.length);
      }),
      { numRuns: 300 },
    );
  });

  it('Paginierung, Papierkorb und Suche', async () => {
    const ws = await freshWorkspace();
    const { model } = unwrap(await createApp(ws, def, { actor: ACTOR }));
    const tm = requireTable(model, 'tbl_query00001');
    const ids: string[] = [];
    for (const t of ['Apfel', 'Birne', 'apfelmus', '100% Saft', 'Kirsche']) ids.push(unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => createRecord(tx, ctx, tm, { [F.text]: t }))).id);
    unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => deleteRecord(tx, ctx, tm, ids[4]!)));
    const q = (spec: Partial<QuerySpec>) => ws.storage.transaction((tx) => runQuery(tx, tm, { tableId: tm.table.id, orderBy: [{ fieldId: F.text, dir: 'asc' }], ...spec }), 'read');
    const page = await q({ limit: 2, offset: 1 });
    expect(page.records.map((r) => r.values[F.text])).toEqual(['Apfel', 'Birne']);
    expect(page.total).toBe(4);
    expect((await q({ search: 'APFEL' })).records.map((r) => r.values[F.text])).toEqual(['Apfel', 'apfelmus']);
    expect((await q({ search: '%' })).records.map((r) => r.values[F.text])).toEqual(['100% Saft']);
    expect((await q({ scope: 'trash' })).records.map((r) => r.values[F.text])).toEqual(['Kirsche']);
  });

});

describe('SQL-Injektion', () => {
  it('Werte und Suchbegriffe landen ausschließlich in Parametern', async () => {
    const ws = await freshWorkspace();
    const { model } = unwrap(await createApp(ws, def, { actor: ACTOR }));
    const tm = requireTable(model, 'tbl_query00001');
    const evil = `'); DROP TABLE t_tbl_query00001; --`;
    const c = compileQuery(tm, { tableId: tm.table.id, where: { op: 'eq', field: F.text, value: evil }, search: evil });
    expect(c.sql).not.toContain('DROP');
    expect(c.params).toContain(evil);
    const res = await ws.storage.transaction((tx) => runQuery(tx, tm, { tableId: tm.table.id, where: { op: 'eq', field: F.text, value: evil } }), 'read');
    expect(res.total).toBe(0);
  });

  it('lehnt unbekannte Felder und unpassende Operatoren ab', async () => {
    const ws = await freshWorkspace();
    const { model } = unwrap(await createApp(ws, def, { actor: ACTOR }));
    const tm = requireTable(model, 'tbl_query00001');
    expect(() => compileQuery(tm, { tableId: tm.table.id, where: { op: 'eq', field: 'fld_xxxxxxxxxx', value: 1 } })).toThrow(/query.field_unknown/);
    expect(() => compileQuery(tm, { tableId: tm.table.id, where: { op: 'contains', field: F.int, value: '1' } })).toThrow(/query.operator/);
  });
});
