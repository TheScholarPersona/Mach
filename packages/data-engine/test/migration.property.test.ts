import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { unwrap } from '@forge/foundation';
import { conversionClass, convertValue, type CanonicalValue, type FieldSpec, type FieldType } from '@forge/field-types';
import type { AppDefinition, FieldDef } from '@forge/definition';
import { applyMigration, columnName, createApp, createRecord, inWriteTransaction, loadActiveApp, planMigration, requireTable, runQuery, tableName, type Workspace } from '../src/index.ts';
import { ACTOR, freshWorkspace } from './helpers.ts';

const APP = 'app_prop000001';
const T = 'tbl_prop000001';
const PRIMARY = 'fld_prim000001';
const SIMPLE: FieldType[] = ['text', 'long_text', 'integer', 'decimal', 'boolean', 'date'];

function baseDef(): AppDefinition {
  return {
    format: 'forge.app',
    formatVersion: 1,
    app: { id: APP, key: 'prop', name: 'Prop', revision: 1 },
    tables: [
      {
        id: T,
        key: 'daten',
        name: 'Daten',
        primaryFieldId: PRIMARY,
        fields: [
          { id: PRIMARY, key: 'titel', label: 'Titel', type: 'text' },
          { id: 'fld_txt0000001', key: 'freitext', label: 'Freitext', type: 'text' },
          { id: 'fld_int0000001', key: 'zahl', label: 'Zahl', type: 'integer' },
        ],
      },
    ],
  };
}

const specFor = (type: FieldType, scale: number): Pick<FieldDef, 'type' | 'options'> => (type === 'decimal' ? { type, options: { scale } } : { type });
const specOf = (f: FieldDef): FieldSpec => ({ type: f.type, options: f.options as FieldSpec['options'] });

type Op =
  | { k: 'add'; type: FieldType; scale: number }
  | { k: 'relabel'; pick: number }
  | { k: 'archive'; pick: number }
  | { k: 'unarchive'; pick: number }
  | { k: 'purge'; pick: number }
  | { k: 'convert'; pick: number; type: FieldType; scale: number }
  | { k: 'unique'; pick: number };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ k: fc.constant('add' as const), type: fc.constantFrom(...SIMPLE), scale: fc.integer({ min: 0, max: 3 }) }),
  fc.record({ k: fc.constant('relabel' as const), pick: fc.nat() }),
  fc.record({ k: fc.constant('archive' as const), pick: fc.nat() }),
  fc.record({ k: fc.constant('unarchive' as const), pick: fc.nat() }),
  fc.record({ k: fc.constant('purge' as const), pick: fc.nat() }),
  fc.record({ k: fc.constant('convert' as const), pick: fc.nat(), type: fc.constantFrom(...SIMPLE), scale: fc.integer({ min: 0, max: 3 }) }),
  fc.record({ k: fc.constant('unique' as const), pick: fc.nat() }),
);

const valueArb = fc.record({
  titel: fc.constantFrom('A', 'B', 'C', 'D'),
  freitext: fc.option(fc.constantFrom('42', '1.234', '3,5', 'ja', 'abc', '2024-02-29', '29.02.2024', '-7', ' 12 '), { nil: null }),
  zahl: fc.option(fc.integer({ min: -1000, max: 1000 }), { nil: null }),
});

/** Wendet eine Operation auf den Entwurf an; null = nicht anwendbar. */
function applyOp(def: AppDefinition, op: Op, counter: { n: number }): AppDefinition | null {
  const d = structuredClone(def);
  d.app.revision++;
  const t = d.tables[0]!;
  const others = t.fields.filter((f) => f.id !== PRIMARY);
  const pick = <X>(xs: X[], i: number) => (xs.length ? xs[i % xs.length] : undefined);
  switch (op.k) {
    case 'add': {
      const id = `fld_gen${String(++counter.n).padStart(7, '0')}`;
      t.fields.push({ id, key: `gen_${counter.n}`, label: `Gen ${counter.n}`, ...specFor(op.type, op.scale) } as FieldDef);
      return d;
    }
    case 'relabel': {
      const f = pick(t.fields, op.pick)!;
      f.label = `${f.label}*`;
      return d;
    }
    case 'archive': {
      const f = pick(others.filter((f) => !f.archived), op.pick);
      if (!f) return null;
      f.archived = true;
      f.unique = false;
      return d;
    }
    case 'unarchive': {
      const f = pick(others.filter((f) => f.archived), op.pick);
      if (!f) return null;
      f.archived = false;
      return d;
    }
    case 'purge': {
      const f = pick(others.filter((f) => f.archived), op.pick);
      if (!f) return null;
      t.fields = t.fields.filter((x) => x.id !== f.id);
      return d;
    }
    case 'convert': {
      const f = pick(others.filter((f) => !f.archived), op.pick);
      if (!f) return null;
      const target = specFor(op.type, op.scale);
      if (f.type === target.type && (f.options?.scale ?? null) === (target.options?.scale ?? null)) return null;
      if (f.type !== target.type && conversionClass(f.type, target.type) === null) return null;
      f.type = target.type;
      if (target.options) f.options = target.options;
      else delete f.options;
      if (f.unique && ['long_text'].includes(f.type)) f.unique = false;
      return d;
    }
    case 'unique': {
      const f = pick(others.filter((f) => !f.archived && f.type !== 'long_text'), op.pick);
      if (!f) return null;
      f.unique = !f.unique;
      return d;
    }
  }
}

async function snapshotState(ws: Workspace) {
  return ws.storage.transaction(
    async (tx) => ({
      cols: (await tx.all<{ name: string }>('SELECT name FROM pragma_table_info(?)', [tableName(T)])).map((c) => c.name),
      rows: await tx.all(`SELECT * FROM ${tableName(T)} ORDER BY id`),
    }),
    'read',
  );
}

describe('Migrationen (Eigenschaft)', () => {
  it('beliebige Änderungsfolgen: Werte, Spalten, Integrität und Views bleiben konsistent', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(valueArb, { minLength: 1, maxLength: 12 }), fc.array(opArb, { minLength: 1, maxLength: 8 }), async (rows, ops) => {
        const ws = await freshWorkspace();
        let def = baseDef();
        const { model } = unwrap(await createApp(ws, def, { actor: ACTOR }));
        const tm0 = requireTable(model, T);
        const expected = new Map<string, Map<string, CanonicalValue | null>>();
        for (const r of rows) {
          const rec = unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => createRecord(tx, ctx, tm0, { [PRIMARY]: r.titel, fld_txt0000001: r.freitext, fld_int0000001: r.zahl })));
          expected.set(rec.id, new Map<string, CanonicalValue | null>([[PRIMARY, r.titel], ['fld_txt0000001', r.freitext], ['fld_int0000001', r.zahl]]));
        }
        const counter = { n: 0 };
        for (const op of ops) {
          const draft = applyOp(def, op, counter);
          if (!draft) continue;
          const preview = unwrap(await planMigration(ws, APP, draft));
          const before = await snapshotState(ws);
          const res = await applyMigration(ws, APP, draft, { actor: ACTOR, confirmedSteps: preview.plan.steps.map((s) => s.id), expectedDefinitionHash: preview.plan.definitionHash });
          if (!res.ok) {
            // Blockiert oder gescheitert → exakt nichts darf sich geändert haben.
            expect(await snapshotState(ws)).toEqual(before);
            expect(unwrap(await loadActiveApp(ws, APP)).def.app.revision).toBe(def.app.revision);
            continue;
          }
          // Erwartung unabhängig fortschreiben
          const oldFields = new Map(def.tables[0]!.fields.map((f) => [f.id, f] as const));
          for (const f of draft.tables[0]!.fields) {
            const old = oldFields.get(f.id);
            for (const vals of expected.values()) {
              if (!old) vals.set(f.id, null);
              else if (old.type !== f.type || (old.options?.scale ?? null) !== (f.options?.scale ?? null)) {
                const v = vals.get(f.id) ?? null;
                const out = v === null ? { kind: 'same' as const, value: null } : convertValue(v, specOf(old), specOf(f), { locale: 'de-DE' });
                vals.set(f.id, out.kind === 'failed' ? null : out.value);
              }
            }
          }
          for (const old of def.tables[0]!.fields) if (!draft.tables[0]!.fields.some((f) => f.id === old.id)) for (const vals of expected.values()) vals.delete(old.id);
          def = draft;

          // 1. Werte
          const tm = requireTable(unwrap(await loadActiveApp(ws, APP)), T);
          const got = await ws.storage.transaction((tx) => runQuery(tx, tm, { tableId: T, scope: 'all', limit: 10_000 }), 'read');
          expect(got.records.length).toBe(expected.size);
          for (const r of got.records) {
            const exp = expected.get(r.id)!;
            for (const [fid, v] of exp) expect([fid, r.values[fid] ?? null]).toEqual([fid, v]);
          }
          // 2. Spalten: genau die Felder der Definition (+ Systemspalten + Schattenspalten)
          const cols = (await snapshotState(ws)).cols;
          const wanted = def.tables[0]!.fields.map((f) => columnName(f.id));
          for (const c of wanted) expect(cols).toContain(c);
          for (const c of cols.filter((c) => c.startsWith('c_'))) expect(wanted.includes(c) || /^c_fld_[0-9a-z]+__r\d+$/.test(c)).toBe(true);
          // 3. Integrität
          const integrity = await ws.storage.transaction((tx) => tx.all<{ integrity_check: string }>('PRAGMA integrity_check'), 'read');
          expect(integrity[0]!.integrity_check).toBe('ok');
          // 4. View lesbar
          const view = await ws.storage.transaction((tx) => tx.all('SELECT count(*) AS n FROM v_prop__daten'), 'read');
          expect(view.length).toBe(1);
        }
      }),
      { numRuns: 60 },
    );
  }, 120_000);
});
