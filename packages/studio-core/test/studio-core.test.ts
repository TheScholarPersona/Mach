import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { unwrap } from '@forge/foundation';
import { validateDefinition, type AppDefinition } from '@forge/definition';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { applyMigration, createApp, openWorkspace, planMigration } from '@forge/data-engine';
import {
  FIELD_TYPE_CATALOG,
  addField,
  addReferenceField,
  addTable,
  changeFieldType,
  moveField,
  newAppDefinition,
  removeField,
  removeTable,
  renameTable,
  setChoices,
  setFieldArchived,
  setTableArchived,
  startDraft,
  updateField,
} from '../src/index.ts';

const example = (): AppDefinition => JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
const errors = (d: AppDefinition) => validateDefinition(d).issues.filter((i) => i.severity === 'error');

describe('Einzeloperationen', () => {
  it('neue App ist gültig', () => {
    const d = newAppDefinition('Haushaltsbuch', new Set(['haushaltsbuch']));
    expect(errors(d)).toEqual([]);
    expect(d.app.key).toBe('haushaltsbuch_2');
  });

  it('Feld hinzufügen: Key aus Bezeichnung, Standardoptionen, erscheint im Formular', () => {
    const d = startDraft(example());
    const r = unwrap(addField(d, 'tbl_8k2m4q7x1p', { label: 'Größe (m²)', type: 'decimal' }));
    const f = r.def.tables[0]!.fields.find((x) => x.id === r.fieldId)!;
    expect(f).toMatchObject({ key: 'groesse_m2', options: { scale: 2 }, createdInRevision: 4 });
    expect(r.def.forms![0]!.layout.sections.at(-1)!.items.at(-1)).toEqual({ fieldId: r.fieldId });
    expect(errors(r.def)).toEqual([]);
    expect(d.tables[0]!.fields.length).toBe(11); // Eingabe unverändert
  });

  it('Auswahloptionen: Umbenennen behält die ID, Entfernen archiviert', () => {
    const d = startDraft(example());
    const f = 'fld_5t7y9u1i3o';
    const r = unwrap(setChoices(d, 'tbl_8k2m4q7x1p', f, [{ id: 'opt_benzin0001', label: 'Super' }, { label: 'Wasserstoff' }]));
    const ch = r.tables[0]!.fields.find((x) => x.id === f)!.options!.choices!;
    expect(ch.find((c) => c.id === 'opt_benzin0001')?.label).toBe('Super');
    expect(ch.find((c) => c.id === 'opt_diesel0001')?.archived).toBe(true);
    expect(ch.find((c) => c.label === 'Wasserstoff')?.id).toMatch(/^opt_/);
    expect(setChoices(d, 'tbl_8k2m4q7x1p', f, [{ label: 'A' }, { label: 'a' }]).ok).toBe(false);
  });

  it('Löschen nur nach Archivieren; Verweise in Ansichten, Formularen und Navigation werden bereinigt', () => {
    const d = startDraft(example());
    const kraftstoff = 'fld_5t7y9u1i3o';
    expect(removeField(d, 'tbl_8k2m4q7x1p', kraftstoff).ok).toBe(false);
    const archived = unwrap(setFieldArchived(d, 'tbl_8k2m4q7x1p', kraftstoff, true));
    const removed = unwrap(removeField(archived, 'tbl_8k2m4q7x1p', kraftstoff));
    expect(JSON.stringify(removed)).not.toContain(kraftstoff);
    expect(removed.views!.some((v) => v.type === 'kanban')).toBe(false); // Kanban ohne Spaltenfeld entfernt
    expect(removed.navigation!.items.map((n) => n.label)).toEqual(['Fahrzeuge']);
    expect(errors(removed)).toEqual([]);
  });

  it('Primärfeld ist geschützt; verbotene Umwandlungen werden abgelehnt', () => {
    const d = startDraft(example());
    expect(setFieldArchived(d, 'tbl_8k2m4q7x1p', 'fld_9b1n3m5k7j', true).ok).toBe(false);
    expect(changeFieldType(d, 'tbl_8k2m4q7x1p', 'fld_8u0i2o4p6a', 'date').ok).toBe(false);
    const ok2 = unwrap(changeFieldType(d, 'tbl_8k2m4q7x1p', 'fld_0q4w6e8r1t', 'decimal'));
    expect(ok2.tables[0]!.fields.find((f) => f.id === 'fld_0q4w6e8r1t')).toMatchObject({ type: 'decimal', options: { scale: 2 } });
    expect(ok2.tables[0]!.fields.find((f) => f.id === 'fld_0q4w6e8r1t')!.default).toBeUndefined();
  });

  it('Tabellen: hinzufügen, umbenennen (Key bleibt), letzte aktive nicht archivierbar', () => {
    const d = newAppDefinition('Test');
    const t = unwrap(addTable(d, 'Kontakte'));
    const renamed = unwrap(renameTable(t.def, t.tableId, 'Personen'));
    expect(renamed.tables[1]).toMatchObject({ key: 'kontakte', name: 'Personen' });
    expect(setTableArchived(d, d.tables[0]!.id, true).ok).toBe(false);
    const arch = unwrap(setTableArchived(renamed, t.tableId, true));
    expect(errors(unwrap(removeTable(arch, t.tableId)))).toEqual([]);
  });
});

describe('Eigenschaft: zufällige Studio-Folgen sind gültig und veröffentlichbar', () => {
  const types = FIELD_TYPE_CATALOG.map((c) => c.type);
  type Op =
    | { k: 'addField'; type: (typeof types)[number]; req: boolean; uniq: boolean }
    | { k: 'addTable' }
    | { k: 'relabel'; i: number }
    | { k: 'flags'; i: number; req: boolean; uniq: boolean }
    | { k: 'convert'; i: number; type: (typeof types)[number] }
    | { k: 'archive'; i: number }
    | { k: 'remove'; i: number }
    | { k: 'choices'; i: number; n: number }
    | { k: 'move'; i: number; up: boolean }
    | { k: 'archiveTable'; i: number }
    | { k: 'addRef'; target: number; req: boolean; inverse: boolean; rule: 'restrict' | 'set_null' | 'cascade' };
  const opArb: fc.Arbitrary<Op> = fc.oneof(
    fc.record({ k: fc.constant('addField' as const), type: fc.constantFrom(...types), req: fc.boolean(), uniq: fc.boolean() }),
    fc.record({ k: fc.constant('addTable' as const) }),
    fc.record({ k: fc.constant('relabel' as const), i: fc.nat() }),
    fc.record({ k: fc.constant('flags' as const), i: fc.nat(), req: fc.boolean(), uniq: fc.boolean() }),
    fc.record({ k: fc.constant('convert' as const), i: fc.nat(), type: fc.constantFrom(...types) }),
    fc.record({ k: fc.constant('archive' as const), i: fc.nat() }),
    fc.record({ k: fc.constant('remove' as const), i: fc.nat() }),
    fc.record({ k: fc.constant('choices' as const), i: fc.nat(), n: fc.integer({ min: 0, max: 4 }) }),
    fc.record({ k: fc.constant('move' as const), i: fc.nat(), up: fc.boolean() }),
    fc.record({ k: fc.constant('archiveTable' as const), i: fc.nat() }),
    fc.record({ k: fc.constant('addRef' as const), target: fc.nat(), req: fc.boolean(), inverse: fc.boolean(), rule: fc.constantFrom('restrict' as const, 'set_null' as const, 'cascade' as const) }),
  );

  function step(d: AppDefinition, op: Op, n: number): AppDefinition {
    const t = d.tables[op.k === 'archiveTable' ? op.i % d.tables.length : n % d.tables.length]!;
    const pick = (i: number) => t.fields[i % t.fields.length]!;
    const r = (() => {
      switch (op.k) {
        case 'addRef':
          return addReferenceField(d, t.id, { label: `Verweis ${n}`, targetTableId: d.tables[op.target % d.tables.length]!.id, required: op.req, inverseLabel: op.inverse ? `Rückwärts ${n}` : null, onDelete: op.rule });
        case 'addField':
          if (op.type === 'reference') return addField(d, t.id, { label: `Feld ${n}`, type: 'text' });
          return addField(d, t.id, { label: `Feld ${n}`, type: op.type, required: op.req, unique: op.uniq, ...(op.type.endsWith('select') ? { options: { choices: [{ id: '', label: 'Eins' }, { id: '', label: 'Zwei' }] } } : {}) });
        case 'addTable':
          return addTable(d, `Tabelle ${n}`);
        case 'relabel':
          return updateField(d, t.id, pick(op.i).id, { label: `${pick(op.i).label}!` });
        case 'flags':
          return updateField(d, t.id, pick(op.i).id, { required: op.req, unique: op.uniq });
        case 'convert':
          return changeFieldType(d, t.id, pick(op.i).id, op.type);
        case 'archive':
          return setFieldArchived(d, t.id, pick(op.i).id, !pick(op.i).archived);
        case 'remove':
          return removeField(d, t.id, pick(op.i).id);
        case 'choices':
          return setChoices(d, t.id, pick(op.i).id, Array.from({ length: op.n }, (_, k) => ({ label: `Option ${k}` })));
        case 'move':
          return moveField(d, t.id, pick(op.i).id, op.up ? -1 : 1);
        case 'archiveTable':
          return setTableArchived(d, t.id, !t.archived);
      }
    })();
    if (!r.ok) return d; // abgelehnte Operation darf nichts verändern
    return 'def' in r.value ? r.value.def : r.value;
  }

  it('jeder Zwischenstand ist gültig; der Endstand lässt sich auf eine leere App veröffentlichen', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { minLength: 1, maxLength: 25 }), async (ops) => {
        const base = newAppDefinition('Generiert');
        const ws = unwrap(await openWorkspace(await createMemoryStorage()));
        unwrap(await createApp(ws, base, { actor: 'test' }));
        let d = startDraft(base);
        ops.forEach((op, n) => {
          d = step(d, op, n);
          const e = errors(d);
          if (e.length) throw new Error(`ungültig nach ${op.k}: ${JSON.stringify(e)}`);
        });
        const plan = unwrap(await planMigration(ws, base.app.id, d)).plan;
        // Löschen archivierter, nie veröffentlichter Felder/Tabellen ist im Entwurf ein „Nicht-Hinzufügen“ – darf nicht blockieren.
        expect(plan.errors).toEqual([]);
        const res = await applyMigration(ws, base.app.id, d, { actor: 'test', confirmedSteps: plan.steps.map((s) => s.id), expectedDefinitionHash: plan.definitionHash });
        expect(res.ok).toBe(true);
      }),
      { numRuns: 150 },
    );
  }, 120_000);
});

describe('Formeln (Stufe B)', () => {
  it('legt Formelfelder an, prüft live, druckt nach Umbenennen neu und schützt verwendete Felder', async () => {
    const { addFormulaField, setFormula, previewFormula, formulaSource, setFieldArchived, removeField, updateField } = await import('../src/index.ts');
    const { validateDefinition } = await import('@forge/definition');
    const base = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
    const T = 'tbl_8k2m4q7x1p';
    expect(previewFormula(base, T, { source: '[Kaufpreis] * ', resultType: 'currency' }).ok).toBe(false);
    expect(previewFormula(base, T, { source: '"x" & [Modell]', resultType: 'currency' }).issues[0]?.code).toBe('formula.result_type');
    const r = addFormulaField(base, T, 'Netto', { source: 'kaufpreis / 1.19', resultType: 'currency' });
    expect(r.ok).toBe(false); // Feldnamen stehen in [ ]
    const a = addFormulaField(base, T, 'Netto', { source: '[kaufpreis] / 1.19', resultType: 'currency' });
    if (!a.ok) throw new Error(a.error.message);
    expect(validateDefinition(a.value.def).issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(formulaSource(a.value.def, T, a.value.fieldId)).toBe('[Kaufpreis] / 1.19');
    const renamed = updateField(a.value.def, T, 'fld_7p1x5m8q2c', { label: 'Brutto' });
    expect(renamed.ok && formulaSource(renamed.value, T, a.value.fieldId)).toBe('[Brutto] / 1.19');
    // Selbstbezug wird erkannt
    const self = setFormula(a.value.def, T, a.value.fieldId, { source: '[Netto] + 1', resultType: 'currency' });
    expect(!self.ok && self.error.message).toMatch(/sich selbst/);
    // Verwendetes Feld kann nicht entfernt werden
    const arch = setFieldArchived(a.value.def, T, 'fld_7p1x5m8q2c', true);
    const rm = arch.ok ? removeField(arch.value, T, 'fld_7p1x5m8q2c') : arch;
    expect(!rm.ok && rm.error.code).toBe('studio.formula_in_use');
  });
});
