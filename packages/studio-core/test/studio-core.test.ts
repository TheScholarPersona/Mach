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

describe('Ansichten und Formulare (Stufe C)', () => {
  it('Ansichten anlegen, ändern, entfernen – Ergebnis bleibt gültig', async () => {
    const m = await import('../src/index.ts');
    const base: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
    const T = 'tbl_8k2m4q7x1p';
    const errors = (d: AppDefinition) => validateDefinition(d).issues.filter((i) => i.severity === 'error').map((i) => `${i.code} ${i.path}`);
    expect(m.addView(base, T, { name: 'Kanban', type: 'kanban', groupFieldId: 'fld_3n9v0r2k1a' }).ok).toBe(false); // Text ist keine Auswahl
    expect(m.addView(base, T, { name: 'Kalender', type: 'calendar' }).ok).toBe(false);
    const cal = unwrap(m.addView(base, T, { name: 'Käufe', type: 'calendar', dateFieldId: 'fld_1w3e5r7t9y' }));
    expect(errors(cal.def)).toEqual([]);
    const upd = unwrap(
      m.updateView(cal.def, cal.viewId, {
        name: 'Käufe 2024',
        columns: ['fld_9b1n3m5k7j', 'fld_3n9v0r2k1a', 'fld_unbekannt'],
        filter: m.conditionsToFilter([{ fieldId: 'fld_1w3e5r7t9y', op: 'gte', value: '2024-01-01' }]),
        sort: [{ fieldId: 'fld_1w3e5r7t9y', dir: 'desc' }],
      }),
    );
    const v = upd.views!.find((x) => x.id === cal.viewId)!;
    expect(v.config!.columns!.map((c) => c.fieldId)).toEqual(['fld_9b1n3m5k7j', 'fld_3n9v0r2k1a']);
    expect(m.filterToConditions(v.config!.filter)).toEqual([{ fieldId: 'fld_1w3e5r7t9y', op: 'gte', value: '2024-01-01' }]);
    expect(m.filterToConditions({ op: 'or', args: [] })).toBeNull();
    expect(errors(upd)).toEqual([]);
    // Navigation auf eine entfernte Ansicht wird mit entfernt
    const rm = unwrap(m.removeView(upd, 'viw_8a0s2d4f6g'));
    expect(rm.navigation!.items.some((n) => n.target.id === 'viw_8a0s2d4f6g')).toBe(false);
    expect(errors(rm)).toEqual([]);
  });

  it('Graph-Ansicht (Stufe V1): ohne Zusatzangaben anlegbar, gültig und ohne Hinweis „als Tabelle angezeigt“', async () => {
    const m = await import('../src/index.ts');
    const base: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
    expect(m.STUDIO_VIEW_TYPES.map((t) => t.type)).toContain('graph');
    const g = unwrap(m.addView(base, 'tbl_8k2m4q7x1p', { name: 'Netz', type: 'graph' }));
    const v = g.def.views!.find((x) => x.id === g.viewId)!;
    expect([v.type, v.config]).toEqual(['graph', undefined]);
    expect(validateDefinition(g.def).issues.filter((i) => i.path.startsWith('/views')).map((i) => i.code)).toEqual([]);
  });

  it('Formularlayout: Abschnitte, Spalten, Felder verschieben und ausblenden', async () => {
    const m = await import('../src/index.ts');
    const base: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
    const errors = (d: AppDefinition) => validateDefinition(d).issues.filter((i) => i.severity === 'error').map((i) => `${i.code} ${i.path}`);
    // Halter hat noch kein Formular → wird erzeugt (ohne Rückwärtsfeld)
    const H = 'tbl_1z3x5c7v9b';
    const e = unwrap(m.ensureForm(base, H));
    const form = e.def.forms!.find((f) => f.id === e.formId)!;
    expect(form.layout.sections[0]!.items.map((i) => i.fieldId)).toEqual(['fld_7c9v1b3n5m', 'fld_0x2c4v6b8n', 'fld_3v5b7n9m1q']);
    const s = unwrap(m.addSection(e.def, e.formId, 'Kontakt'));
    let d = unwrap(m.placeFormField(s.def, e.formId, 'fld_0x2c4v6b8n', s.sectionId, 0));
    d = unwrap(m.placeFormField(d, e.formId, 'fld_3v5b7n9m1q', s.sectionId, 0));
    d = unwrap(m.updateSection(d, e.formId, s.sectionId, { columns: 1 }));
    const secs = d.forms!.find((f) => f.id === e.formId)!.layout.sections;
    expect(secs[1]!.items.map((i) => i.fieldId)).toEqual(['fld_3v5b7n9m1q', 'fld_0x2c4v6b8n']);
    expect(m.hideFormField(d, e.formId, 'fld_7c9v1b3n5m').ok).toBe(false); // Pflichtfeld
    d = unwrap(m.hideFormField(d, e.formId, 'fld_3v5b7n9m1q'));
    expect(m.fieldsNotInForm(d, e.formId).map((f) => f.id)).toEqual(['fld_3v5b7n9m1q']);
    d = unwrap(m.removeSection(d, e.formId, secs[0]!.id));
    expect(d.forms!.find((f) => f.id === e.formId)!.layout.sections[0]!.items.map((i) => i.fieldId)).toEqual(['fld_0x2c4v6b8n', 'fld_7c9v1b3n5m']);
    expect(m.removeSection(d, e.formId, d.forms!.find((f) => f.id === e.formId)!.layout.sections[0]!.id).ok).toBe(false);
    expect(errors(d)).toEqual([]);
  });
});

describe('Dashboards (Stufe D1)', () => {
  it('Felder und Tabellen, die ein Dashboard verwendet, können nicht gelöscht werden', async () => {
    const m = await import('../src/index.ts');
    const base: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
    const T = 'tbl_8k2m4q7x1p';
    base.dashboards = [{ id: 'dsh_flotte0000', name: 'Flotte', widgets: [{ id: 'wdg_herst00000', type: 'bar', title: 'Je Hersteller', source: { tableId: T }, measure: { fn: 'count' }, groupBy: { fieldId: 'fld_3n9v0r2k1a' } }] }];
    const arch = unwrap(m.setFieldArchived(base, T, 'fld_3n9v0r2k1a', true));
    const rm = m.removeField(arch, T, 'fld_3n9v0r2k1a');
    expect(!rm.ok && rm.error.message).toMatch(/Dashboard „Flotte“/);
    const archT = structuredClone(base);
    archT.tables[0]!.archived = true; // direkt gesetzt: Tabellen mit Beziehungen lassen sich im Studio (noch) nicht archivieren
    const rmT = m.removeTable(archT, T);
    expect(!rmT.ok && rmT.error.code).toBe('studio.dashboard_in_use');
  });
});

describe('Dashboard-Designer (Stufe D4)', () => {
  const load = (): AppDefinition => JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
  const T = 'tbl_8k2m4q7x1p';
  const errors = (d: AppDefinition) => validateDefinition(d).issues.filter((i) => i.severity === 'error').map((i) => `${i.code} ${i.path}`);

  it('anlegen, ändern, verschieben, entfernen – mit Prüfung und Bereinigung', async () => {
    const m = await import('../src/index.ts');
    const a = unwrap(m.addDashboard(load(), 'Flotte'));
    const bad = m.addWidget(a.def, a.dashboardId, { type: 'bar', title: 'X', source: { tableId: T }, measure: { fn: 'sum', fieldId: 'fld_3n9v0r2k1a' } });
    expect(!bad.ok && bad.error.code).toBe('studio.widget_invalid');
    expect(m.checkWidget(a.def, { type: 'line', title: '', source: { tableId: T }, measure: { fn: 'count' }, groupBy: { fieldId: 'fld_5t7y9u1i3o' } }).map((p) => p.code)).toEqual(['widget.title', 'widget.line_date']);
    // Kennzahl mit Gruppierung → Gruppierung wird entfernt; Datum ohne Zeitraster → Monat
    const k = unwrap(m.addWidget(a.def, a.dashboardId, { type: 'kpi', title: 'Anzahl', source: { tableId: T }, measure: { fn: 'count' }, groupBy: { fieldId: 'fld_5t7y9u1i3o' } }));
    const l = unwrap(m.addWidget(k.def, a.dashboardId, { type: 'line', title: 'Käufe', width: 9, source: { tableId: T }, measure: { fn: 'count' }, groupBy: { fieldId: 'fld_1w3e5r7t9y' } }));
    const ws = l.def.dashboards![0]!.widgets;
    expect(ws[0]!.groupBy).toBeUndefined();
    expect(ws[1]).toMatchObject({ width: 4, groupBy: { bucket: 'month' } });
    expect(errors(l.def)).toEqual([]);
    const moved = unwrap(m.moveWidget(l.def, a.dashboardId, l.widgetId, -1));
    expect(moved.dashboards![0]!.widgets[0]!.id).toBe(l.widgetId);
    const upd = unwrap(m.updateWidget(moved, a.dashboardId, l.widgetId, { ...ws[1]!, type: 'bar', groupBy: { fieldId: 'fld_5t7y9u1i3o', bucket: 'year' } }));
    expect(upd.dashboards![0]!.widgets[0]!.groupBy).toEqual({ fieldId: 'fld_5t7y9u1i3o' }); // Zeitraster nur bei Datum
    const renamed = unwrap(m.updateDashboard(upd, a.dashboardId, { name: 'Flotte 2026', description: 'Kennzahlen' }));
    expect(renamed.dashboards![0]).toMatchObject({ name: 'Flotte 2026', description: 'Kennzahlen' });
    const gone = unwrap(m.removeDashboard(renamed, a.dashboardId));
    expect(gone.dashboards).toEqual([]);
    expect(m.groupFieldsForWidget(load(), load().tables[1]!).map((f) => f.label)).not.toContain('Fahrzeuge'); // Rückwärtsfeld nicht gruppierbar
  });

  it('Eigenschaft: Folgen von Dashboard-Operationen ergeben immer eine gültige Definition', async () => {
    const m = await import('../src/index.ts');
    const fields = ['fld_5t7y9u1i3o', 'fld_3n9v0r2k1a', 'fld_1w3e5r7t9y', 'fld_2a4s6d8f0g', 'fld_8u0i2o4p6a', 'fld_0q4w6e8r1t'];
    const op = fc.record({
      kind: fc.constantFrom('add', 'update', 'move', 'remove'),
      type: fc.constantFrom('kpi', 'bar', 'line', 'donut', 'table'),
      fn: fc.constantFrom('count', 'sum', 'avg', 'min', 'max'),
      measure: fc.constantFrom(undefined, 'fld_7p1x5m8q2c', 'fld_0q4w6e8r1t', 'fld_3n9v0r2k1a'),
      group: fc.constantFrom(undefined, ...fields),
      width: fc.integer({ min: 0, max: 6 }),
      i: fc.nat(),
    });
    fc.assert(
      fc.property(fc.array(op, { maxLength: 12 }), (ops) => {
        const start = unwrap(m.addDashboard(load(), 'D'));
        const dashboardId = start.dashboardId;
        let def = start.def;
        for (const o of ops) {
          const ws = def.dashboards![0]!.widgets;
          const w = { type: o.type, title: 'W', width: o.width, source: { tableId: T }, measure: { fn: o.fn, ...(o.measure ? { fieldId: o.measure } : {}) }, ...(o.group ? { groupBy: { fieldId: o.group } } : {}) } as never;
          const target = ws[o.i % Math.max(1, ws.length)];
          const r =
            o.kind === 'add' ? m.addWidget(def, dashboardId, w)
            : !target ? null
            : o.kind === 'update' ? m.updateWidget(def, dashboardId, target.id, w)
            : o.kind === 'move' ? m.moveWidget(def, dashboardId, target.id, o.i % 2 ? 1 : -1)
            : m.removeWidget(def, dashboardId, target.id);
          if (r?.ok) def = 'def' in (r.value as object) ? (r.value as { def: AppDefinition }).def : (r.value as AppDefinition);
          if (errors(def).length) return false;
        }
        return true;
      }),
      { numRuns: 150 },
    );
  });
});

describe('Dashboard-Filter im Studio (Stufe D5)', () => {
  it('anlegen, ändern, entfernen; nur passende Felder; Löschschutz', async () => {
    const m = await import('../src/index.ts');
    const base: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
    const T = 'tbl_8k2m4q7x1p';
    const a = unwrap(m.addDashboard(base, 'Flotte'));
    const w = unwrap(m.addWidget(a.def, a.dashboardId, { type: 'kpi', title: 'Anzahl', source: { tableId: T }, measure: { fn: 'count' } }));
    expect(m.filterFieldsFor(base, base.tables[0]!, 'period').map((f) => f.label)).toEqual(['Kaufdatum', 'Erstellt am']);
    expect(m.filterFieldsFor(base, base.tables[0]!, 'choice').map((f) => f.label)).toEqual(['Kraftstoff', 'Im Bestand', 'Halter']);
    expect(m.filterFieldsFor(base, base.tables[1]!, 'choice')).toEqual([]); // Rückwärtsfeld nicht
    const bad = m.addDashboardFilter(w.def, a.dashboardId, { kind: 'period', label: 'X', tableId: T, fieldId: 'fld_5t7y9u1i3o' });
    expect(!bad.ok && bad.error.code).toBe('studio.filter_invalid');
    const f = unwrap(m.addDashboardFilter(w.def, a.dashboardId, { kind: 'period', label: 'Kauf', tableId: T, fieldId: 'fld_1w3e5r7t9y', defaultPeriod: 'this_year' }));
    const g = unwrap(m.updateDashboardFilter(f.def, a.dashboardId, f.filterId, { kind: 'choice', label: 'Kraftstoff', tableId: T, fieldId: 'fld_5t7y9u1i3o', defaultPeriod: 'today' }));
    expect(g.dashboards![0]!.filters).toEqual([{ id: f.filterId, kind: 'choice', label: 'Kraftstoff', tableId: T, fieldId: 'fld_5t7y9u1i3o' }]); // Voreinstellung entfällt
    expect(validateDefinition(g).issues.filter((i) => i.severity === 'error')).toEqual([]);
    const arch = unwrap(m.setFieldArchived(g, T, 'fld_5t7y9u1i3o', true));
    expect(m.removeField(arch, T, 'fld_5t7y9u1i3o').ok).toBe(false); // vom Filter verwendet
    expect(unwrap(m.removeDashboardFilter(g, a.dashboardId, f.filterId)).dashboards![0]!.filters).toBeUndefined();
  });
});
