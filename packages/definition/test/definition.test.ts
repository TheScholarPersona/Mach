import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync, readdirSync } from 'node:fs';
import { canonicalJson } from '@forge/foundation';
import { CURRENT_FORMAT_VERSION, canonicalDefinition, definitionHash, loadDefinition, validateDefinition, type AppDefinition } from '../src/index.ts';

const root = new URL('../../../', import.meta.url);
const exampleText = readFileSync(new URL('schema/examples/fahrzeugverwaltung.forge.json', root), 'utf8');
const example = (): AppDefinition => JSON.parse(exampleText);
const codes = (d: unknown) => validateDefinition(d).issues.filter((i) => i.severity === 'error').map((i) => i.code);
const mutate = (fn: (d: AppDefinition) => void): AppDefinition => {
  const d = example();
  fn(d);
  return d;
};
const vehicles = (d: AppDefinition) => d.tables[0]!;
const field = (d: AppDefinition, key: string) => d.tables.flatMap((t) => t.fields).find((f) => f.key === key)!;

describe('Beispiel Fahrzeugverwaltung', () => {
  it('ist gültig; nicht unterstützte Teile sind Warnungen', () => {
    const r = loadDefinition(exampleText);
    expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(r.valid).toBe(true);
    expect(r.hash).toMatch(/^[0-9a-f]{64}$/);
    // Verknüpfungen sind seit Stufe A unterstützt; offen bleiben Formel (0.5) und Kanban-Ansicht.
    expect(r.issues.map((i) => i.code).sort()).toEqual(['field.unsupported_in_runtime', 'view.unsupported_in_runtime']);
  });

  it('Hash ist unabhängig von Formatierung, Schlüsselreihenfolge und $schema', () => {
    const a = example();
    const b = JSON.parse(canonicalJson(a));
    delete b.$schema;
    expect(definitionHash(a)).toBe(definitionHash(b));
    expect(canonicalDefinition(a)).not.toContain('$schema');
    expect(definitionHash(mutate((d) => (d.app.name = 'Anders')))).not.toBe(definitionHash(a));
  });
});

describe('Fixtures aller Formatversionen', () => {
  const dir = new URL('./fixtures/', import.meta.url);
  const versions = readdirSync(dir).filter((d) => /^v\d+$/.test(d));
  it('decken alle Versionen bis zur aktuellen ab', () => {
    expect(versions.map((v) => Number(v.slice(1))).sort()).toEqual(Array.from({ length: CURRENT_FORMAT_VERSION }, (_, i) => i + 1));
  });
  for (const v of versions) {
    for (const f of readdirSync(new URL(`${v}/`, dir))) {
      it(`${v}/${f} wird hochgestuft und ist gültig`, () => {
        const r = loadDefinition(readFileSync(new URL(`${v}/${f}`, dir), 'utf8'));
        expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
        expect(r.definition?.formatVersion).toBe(CURRENT_FORMAT_VERSION);
      });
    }
  }
});

describe('Laden', () => {
  it('lehnt kaputtes JSON, falsches Format und zu neue Versionen ab', () => {
    expect(loadDefinition('{').issues[0]!.code).toBe('definition.json');
    expect(loadDefinition({ format: 'x' }).issues[0]!.code).toBe('definition.format');
    expect(loadDefinition({ ...example(), formatVersion: 99 }).issues[0]!.code).toBe('definition.format_too_new');
    expect(loadDefinition('x'.repeat(6 * 1024 * 1024)).issues[0]!.code).toBe('definition.too_large');
  });
});

describe('Stufe 1: Struktur', () => {
  it('meldet fehlende und unbekannte Angaben mit Pfad', () => {
    const r = validateDefinition(mutate((d) => {
      delete (vehicles(d) as Partial<typeof d.tables[0]>).primaryFieldId;
      (field(d, 'hersteller') as unknown as Record<string, unknown>).farbe = 'rot';
    }));
    expect(r.valid).toBe(false);
    expect(r.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'schema.required', path: '/tables/0', message: 'Pflichtangabe „primaryFieldId“ fehlt' }),
        expect.objectContaining({ code: 'schema.additionalProperties', path: '/tables/0/fields/1', message: 'Unbekannte Angabe „farbe“' }),
      ]),
    );
  });
  it('erlaubt x-Erweiterungen, aber keine lesbaren IDs', () => {
    expect(validateDefinition(mutate((d) => ((d as unknown as Record<string, unknown>)['x-eigen'] = { a: 1 }))).valid).toBe(true);
    expect(codes(mutate((d) => (vehicles(d).id = 'vehicles')))).toContain('schema.pattern');
  });
  it('verlangt typabhängige Optionen', () => {
    expect(codes(mutate((d) => delete field(d, 'kaufpreis').options))).toContain('schema.required');
  });
});

describe('Stufe 2: Semantik', () => {
  const cases: [string, (d: AppDefinition) => void][] = [
    ['id.duplicate', (d) => (field(d, 'modell').id = field(d, 'hersteller').id)],
    ['key.duplicate', (d) => (field(d, 'modell').key = 'hersteller')],
    ['ref.field_missing', (d) => (vehicles(d).primaryFieldId = 'fld_gibtesnicht01')],
    ['ref.field_wrong_table', (d) => (vehicles(d).primaryFieldId = field(d, 'name').id)],
    ['table.primary_type', (d) => (vehicles(d).primaryFieldId = field(d, 'aktiv').id)],
    ['field.options.currency', (d) => (field(d, 'kaufpreis').options!.currency = 'XXQ')],
    ['field.options.choice_duplicate_label', (d) => field(d, 'kraftstoff').options!.choices!.push({ id: 'opt_zzzzzzzzzz', label: 'benzin' })],
    ['field.default_invalid', (d) => (field(d, 'kilometerstand').default = 'viel')],
    ['field.default_rule', (d) => (field(d, 'kilometerstand').default = -5)],
    ['field.validation_range', (d) => (field(d, 'hersteller').validation = { min: 1 })],
    ['field.validation_pattern', (d) => (field(d, 'hersteller').validation = { pattern: '([' })],
    ['field.computed_required', (d) => (field(d, 'erstellt').required = true)],
    ['field.unique_type', (d) => {
      const f = field(d, 'kraftstoff');
      f.type = 'multi_select';
      f.unique = true;
    }],
    ['field.revision', (d) => (field(d, 'modell').createdInRevision = 99)],
    ['ref.relation_missing', (d) => (field(d, 'halter').options!.relationId = 'rel_gibtesnicht01')],
    ['relation.from_field', (d) => (d.relations![0]!.from.fieldId = field(d, 'modell').id)],
    ['relation.inverse_field', (d) => (d.relations![0]!.to.inverseFieldId = field(d, 'name').id)],
    ['relation.set_null_required', (d) => {
      d.relations![0]!.onDelete = 'set_null';
      field(d, 'halter').required = true;
    }],
    ['index.type', (d) => (vehicles(d).indexes![0]!.fieldIds = [field(d, 'preis_pro_km').id])],
    ['view.duplicate_column', (d) => d.views![0]!.config!.columns!.push({ fieldId: field(d, 'hersteller').id })],
    ['view.kanban_group', (d) => delete d.views![2]!.config!.groupFieldId],
    ['view.field_type', (d) => (d.views![2]!.config!.groupFieldId = field(d, 'hersteller').id)],
    ['filter.operator', (d) => (d.views![1]!.config!.filter = { op: 'contains', field: field(d, 'aktiv').id, value: 'x' })],
    ['filter.value', (d) => (d.views![1]!.config!.filter = { op: 'gte', field: field(d, 'kilometerstand').id, value: 'viel' })],
    ['filter.value', (d) => (d.views![1]!.config!.filter = { op: 'in', field: field(d, 'kraftstoff').id, value: ['opt_unbekannt01'] })],
    ['filter.value_missing', (d) => (d.views![1]!.config!.filter = { op: 'eq', field: field(d, 'aktiv').id })],
    ['filter.too_deep', (d) => {
      let f: never = { op: 'eq', field: field(d, 'aktiv').id, value: true } as never;
      for (let i = 0; i < 20; i++) f = { op: 'not', arg: f } as never;
      d.views![1]!.config!.filter = f;
    }],
    ['form.duplicate_field', (d) => d.forms![0]!.layout.sections[0]!.items.push({ fieldId: field(d, 'hersteller').id })],
    ['nav.target_missing', (d) => (d.navigation!.items[0]!.target.id = 'viw_gibtesnicht01')],
    ['formula.field_missing', (d) => {
      const ast = field(d, 'preis_pro_km').options!.expression!.ast as { args: { args: { field: string }[] }[] };
      ast.args[0]!.args[0]!.field = 'fld_gibtesnicht01';
    }],
    ['formula.field_table', (d) => {
      const ast = field(d, 'preis_pro_km').options!.expression!.ast as { args: { args: { field: string }[] }[] };
      ast.args[0]!.args[0]!.field = field(d, 'name').id;
    }],
  ];
  it.each(cases)('%s', (code, fn) => {
    expect(codes(mutate(fn))).toContain(code);
  });

  it('erkennt Zirkelbezüge zwischen Formeln', () => {
    const d = mutate((d) => {
      const t = vehicles(d);
      const a = field(d, 'preis_pro_km');
      const b = { ...structuredClone(a), id: 'fld_zirkel000001', key: 'zirkel', label: 'Zirkel' };
      b.options!.expression!.ast = { field: a.id };
      a.options!.expression!.ast = { op: '+', args: [{ field: b.id }, { lit: 1 }] };
      t.fields.push(b);
    });
    const issues = validateDefinition(d).issues.filter((i) => i.code === 'formula.cycle');
    expect(issues.length).toBeGreaterThan(0);
    expect(issues[0]!.message).toMatch(/Zirkelbezug: .* → /);
  });

  it('warnt bei Pflichtfeldern, die im Formular fehlen', () => {
    const d = mutate((d) => (d.forms![0]!.layout.sections[0]!.items = d.forms![0]!.layout.sections[0]!.items.filter((i) => i.fieldId !== field(d, 'hersteller').id)));
    const r = validateDefinition(d);
    expect(r.valid).toBe(true);
    expect(r.issues.map((i) => i.code)).toContain('form.required_missing');
  });

  it('hält bösartige Labels aus – sie sind nur Daten', () => {
    const r = validateDefinition(mutate((d) => (field(d, 'hersteller').label = `"; DROP TABLE x; --<script>alert(1)</script>`)));
    expect(r.valid).toBe(true);
  });
});

describe('Eigenschaft: erzeugte Definitionen', () => {
  const simpleTypes = ['text', 'integer', 'decimal', 'boolean', 'date', 'single_select'] as const;
  const arbDef = fc
    .array(fc.array(fc.constantFrom(...simpleTypes), { minLength: 0, maxLength: 6 }), { minLength: 1, maxLength: 4 })
    .map((tables) => {
      let n = 0;
      const id = (p: string) => `${p}_${String(++n).padStart(10, '0')}`;
      const def: AppDefinition = {
        format: 'forge.app',
        formatVersion: 1,
        app: { id: id('app'), key: 'gen', name: 'Generiert', revision: 1 },
        tables: tables.map((types, ti) => {
          const fields = [{ id: id('fld'), key: 'titel', label: 'Titel', type: 'text' as const }, ...types.map((t, fi) => ({
            id: id('fld'),
            key: `f${fi}`,
            label: `Feld ${fi}`,
            type: t,
            ...(t === 'decimal' ? { options: { scale: 2 } } : {}),
            ...(t === 'single_select' ? { options: { choices: [{ id: id('opt'), label: 'A' }, { id: id('opt'), label: 'B' }] } } : {}),
          }))];
          return { id: id('tbl'), key: `t${ti}`, name: `Tabelle ${ti}`, primaryFieldId: fields[0]!.id, fields };
        }),
      };
      def.views = def.tables.map((t) => ({ id: id('viw'), tableId: t.id, name: 'Alle', type: 'table' as const, config: { columns: t.fields.map((f) => ({ fieldId: f.id })), sort: [{ fieldId: t.fields[0]!.id, dir: 'asc' as const }] } }));
      def.forms = def.tables.map((t) => ({ id: id('frm'), tableId: t.id, name: 'Bearbeiten', layout: { sections: [{ id: id('sec'), items: t.fields.map((f) => ({ fieldId: f.id })) }] } }));
      return def;
    });

  it('sind gültig, und jede verbogene Feld-Referenz wird erkannt', () => {
    fc.assert(
      fc.property(arbDef, fc.nat(), (def, pick) => {
        if (!validateDefinition(def).valid) return false;
        const broken = structuredClone(def);
        const col = broken.views!.flatMap((v) => v.config!.columns!);
        col[pick % col.length]!.fieldId = 'fld_9999999999';
        return validateDefinition(broken).issues.some((i) => i.code === 'ref.field_missing');
      }),
      { numRuns: 200 },
    );
  });
});
