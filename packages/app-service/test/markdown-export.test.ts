import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace, type RecordData } from '@forge/data-engine';
import type { FieldDef, TableDef } from '@forge/definition';
import { ForgeService } from '../src/index.ts';
import { cell, toMarkdown } from '../src/markdown-export.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const HA = 'tbl_1z3x5c7v9b';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', preis: 'fld_7p1x5m8q2c', halter: 'fld_2a4s6d8f0g', name: 'fld_7c9v1b3n5m', modell: 'fld_6h8j0k2l4z' };

const f = (id: string, type: string, label: string, options?: object) => ({ id, key: id, label, type, ...(options ? { options } : {}) }) as unknown as FieldDef;
const rec = (id: string, values: RecordData['values']): RecordData => ({ id, version: 1, createdAt: '', updatedAt: '', deletedAt: null, hlc: '', values });
const WIKI: TableDef = { id: 'tbl_w', key: 'seiten', name: 'Seiten', primaryFieldId: 'fld_t', fields: [f('fld_t', 'text', 'Titel'), f('fld_s', 'text', 'Status'), f('fld_i', 'long_text', 'Inhalt', { format: 'markdown' })] } as unknown as TableDef;
const base = { title: 'Wissen', app: { key: 'wissen', name: 'Wissen' }, exportedAt: '2026-12-02T10:00:00.000Z', labels: {} };

describe('Markdown-Export (Stufe E6)', () => {
  it('Tabelle: Kopf, Ausrichtung für Zahlen, „|“ und Zeilenumbrüche maskiert; YAML-Kopf optional', () => {
    const t = { id: 't', key: 'k', name: 'K', primaryFieldId: 'a', fields: [f('a', 'text', 'Name'), f('b', 'integer', 'Anzahl')] } as unknown as TableDef;
    const md = toMarkdown([{ table: t, records: [rec('1', { a: 'A | B\nC', b: 1200 })] }], { ...base, layout: 'table', frontmatter: true });
    expect(md).toBe(['---', 'title: "Wissen"', 'forge_app: "wissen"', 'forge_table: "k"', 'exported: "2026-12-02T10:00:00.000Z"', 'tags: [forge]', '---', '', '# Wissen', '', '| Name | Anzahl |', '| --- | ---: |', '| A \\| B C | 1.200 |', ''].join('\n'));
  });

  it('Abschnitte: Überschrift je Eintrag, Feldliste, Wiki-Inhalt unverändert mit [[Verweisen]] und tiefer gestuften Überschriften', () => {
    const md = toMarkdown([{ table: WIKI, records: [rec('1', { fld_t: 'Start *hier*', fld_s: 'offen', fld_i: '# Ziel\nSiehe [[Projekt A]] und **fett**.' }), rec('2', { fld_t: 'Leer', fld_s: null, fld_i: null })] }], { ...base, layout: 'sections' });
    expect(md).toBe(['# Wissen', '', '## Start \\*hier\\*', '', '- **Status:** offen', '', '### Inhalt', '', '#### Ziel', 'Siehe [[Projekt A]] und **fett**.', '', '## Leer', ''].join('\n'));
  });

  it('Eigenschaft: eine Tabellenzelle bricht die Markdown-Tabelle nie', () => {
    fc.assert(fc.property(fc.string({ maxLength: 80 }), (s) => !/(^|[^\\])\|/.test(cell(s).replace(/\\\\/g, '')) && !/\n/.test(cell(s))));
  });

  it('Dienst: einzelner Eintrag, markierte Einträge, Ansicht mit Spalten, ganze App; Verknüpfungen mit Namen', async () => {
    const ws = unwrap(await openWorkspace(await createMemoryStorage()));
    const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
    const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    unwrap(await designer.installApp(JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'))));
    const add = async (tableId: string, values: Record<string, unknown>) => (await designer.execute({ type: 'record.create', appId: APP, tableId, values: values as never })).ok;
    expect(await add(HA, { [F.name]: 'Erika Muster' })).toBe(true);
    const halter = (await designer.query(APP, { tableId: HA })).records[0]!.id;
    await add(FZ, { [F.kz]: 'B-MD 1', [F.hersteller]: 'VW', [F.preis]: 1_234_550n, [F.halter]: halter });
    await add(FZ, { [F.kz]: 'B-MD 2', [F.hersteller]: 'Kia' });
    const ids = (await designer.query(APP, { tableId: FZ, orderBy: [{ fieldId: F.kz, dir: 'asc' }] })).records.map((r) => r.id);
    const one = await designer.exportMarkdown(APP, { tableId: FZ, recordIds: [ids[0]!], layout: 'sections' });
    expect(one.fileName).toBe('b-md-1.md');
    expect(one.text).toContain('# B-MD 1');
    expect(one.text).toContain('- **Kaufpreis:** 12.345,50');
    expect(one.text).toContain('- **Halter:** Erika Muster');
    const marked = await designer.exportMarkdown(APP, { tableId: FZ, recordIds: ids, layout: 'table', columns: [F.hersteller, F.preis] });
    const lines = marked.text.split('\n').slice(2, 6);
    expect(lines.slice(0, 2)).toEqual(['| Kennzeichen | Hersteller | Kaufpreis |', '| --- | --- | ---: |']);
    expect(lines[2]).toMatch(/^\| B-MD 1 \| VW \| 12\.345,50\s€ \|$/);
    expect(lines[3]).toBe('| B-MD 2 | Kia |  |');
    const view = await designer.exportMarkdown(APP, { query: { tableId: FZ, where: { op: 'eq', field: F.hersteller, value: 'Kia' } }, layout: 'table' });
    expect(view.text).toContain('B-MD 2');
    expect(view.text).not.toContain('B-MD 1');
    const app = await designer.exportMarkdown(APP, { layout: 'sections', frontmatter: true });
    expect(app.fileName).toBe('fahrzeugverwaltung.md');
    expect(app.text).toMatch(/^---\ntitle: "Fahrzeugverwaltung"/);
    expect(app.text).toContain('## Fahrzeuge');
    expect(app.text).toContain('## Halter');
    expect(app.text).toContain('### Erika Muster');
  }, 30_000);
});
