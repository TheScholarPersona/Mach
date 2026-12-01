import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import { validateDefinition } from '@forge/definition';
import { ForgeService, findCandidates, genericTemplate, inferType, parseDate, parseNumber, parseStructure } from '../src/index.ts';

const STRUCTURE = {
  title: 'Aufgabenliste',
  forms: [
    { title: 'Neue Aufgabe', fields: [
      { label: 'Titel', kind: 'text', required: true },
      { label: 'Fällig am', kind: 'date' },
      { label: 'Priorität', kind: 'select', options: ['Hoch', 'Mittel', 'Niedrig'] },
      { label: 'Erledigt', kind: 'checkbox' },
      { label: 'Kosten', kind: 'number', step: '0.01' },
      { label: 'Suche', kind: 'search' },
    ] },
  ],
  tables: [{ title: 'Übersicht', columns: ['Titel', 'Betrag', 'Datum', 'Status'], rows: [['A', '1.234,50 €', '01.12.2026', 'offen'], ['B', '20 €', '2026-12-02', 'offen'], ['C', '3,5', '03.12.2026', 'erledigt'], ['D', '4', '04.12.2026', 'offen']] }],
};
const STATE = { todos: JSON.stringify([{ id: 'x1', titel: 'Steuer', faellig: '2026-12-20', erledigt: false, stunden: 2 }, { id: 'x2', titel: 'Reifen', erledigt: true, stunden: 1.5 }]), theme: 'dark' };

describe('Allgemeine Umwandlung (Stufe K1c)', () => {
  it('Zahlen, Daten, Typableitung', () => {
    expect([parseNumber('1.234,50 €'), parseNumber('3,5'), parseNumber('12.5'), parseNumber('1.234'), parseNumber('abc')]).toEqual(['1234.50', '3.5', '12.5', '1234', null]);
    expect([parseDate('1.2.2026'), parseDate('2026-12-02'), parseDate('2026/12/02')]).toEqual(['2026-02-01', '2026-12-02', null]);
    expect(inferType('Betrag', ['1', '2,50'])).toEqual({ type: 'currency', currency: true });
    expect(inferType('Anzahl', ['1', '2', null])).toEqual({ type: 'integer' });
    expect(inferType('Status', ['offen', 'offen', 'zu', 'offen'])).toEqual({ type: 'single_select', options: ['offen', 'zu'] });
    expect(inferType('Fertig', [true, false]).type).toBe('boolean');
    expect(inferType('Mail', ['a@b.de']).type).toBe('email');
  });

  it('Beschreibung aus der Sandbox wird geprüft (Form, Grenzen)', () => {
    expect(parseStructure(null)).toBeNull();
    expect(parseStructure({ forms: 'x', tables: [] })).toBeNull();
    const s = parseStructure({ title: 'T', forms: [{ title: 'F', fields: [{ label: '<b>x</b>', kind: 'text' }, { label: 5, kind: 'text' }] }], tables: [] })!;
    expect(s.forms[0]!.fields).toEqual([{ label: '<b>x</b>', kind: 'text' }]); // Text bleibt Text (Anzeige nur über textContent)
  });

  it('Kandidaten aus Formular, Tabelle und gespeicherter Liste; Vorlage gültig mit Daten', () => {
    const c = findCandidates(parseStructure(STRUCTURE), STATE);
    expect(c.map((x) => [x.source, x.name, x.suggested])).toEqual([['form', 'Neue Aufgabe', true], ['table', 'Übersicht', true], ['state', 'Todos', true]]);
    expect(c[0]!.fields.map((f) => [f.label, f.type])).toEqual([['Titel', 'text'], ['Fällig am', 'date'], ['Priorität', 'single_select'], ['Erledigt', 'boolean'], ['Kosten', 'currency']]);
    expect(c[1]!.fields.map((f) => f.type)).toEqual(['text', 'currency', 'date', 'single_select']);
    expect(c[2]!.fields.map((f) => [f.label, f.type])).toEqual([['Titel', 'text'], ['Faellig', 'date'], ['Erledigt', 'boolean'], ['Stunden', 'decimal']]);
    const { template, report } = genericTemplate(c, 'Aufgaben-Tool', true);
    expect(validateDefinition(template.definition).issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(report.tables.map((t) => [t.name, t.records])).toEqual([['Neue Aufgabe', 0], ['Übersicht', 4], ['Todos', 2]]);
    expect(report.droppedValues).toBe(0);
  });

  it('Formular-Doppel einer gespeicherten Liste wird nicht vorgeschlagen; Liste übernimmt Typ des Formularfelds', () => {
    const st = parseStructure({ title: '', forms: [{ title: 'Eingabe', fields: [{ label: 'Titel', kind: 'text' }, { label: 'Priorität', kind: 'select', options: ['Hoch', 'Niedrig'] }, { label: 'Erledigt', kind: 'checkbox' }] }], tables: [] });
    const c = findCandidates(st, { liste: JSON.stringify([{ titel: 'A', prioritaet: 'Hoch', erledigt: false }]) });
    expect(c.map((x) => [x.name, x.suggested])).toEqual([['Eingabe', false], ['Liste', true]]);
    expect(c[0]!.origin).toBe('Formular – entspricht wohl „Liste“');
    expect(c[1]!.fields.find((f) => f.label === 'Priorität')).toMatchObject({ type: 'single_select', options: ['Hoch', 'Niedrig'] });
    expect(c[1]!.rows).toEqual([{ Titel: 'A', Priorität: 'Hoch', Erledigt: false }]);
  });

  it('Dienst: Vorschau und Umwandeln mit Auswahl; Daten korrekt typisiert', async () => {
    const ws = unwrap(await openWorkspace(await createMemoryStorage()));
    const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
    const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    const { id } = unwrap(await designer.importHtmlApp({ bytes: new TextEncoder().encode('<!doctype html><title>Aufgabenliste</title><form><input id="t"></form>') }));
    unwrap(await designer.saveHtmlState(id, { set: STATE }));
    const p = unwrap(await designer.htmlConversionPreview(id, STRUCTURE));
    expect([p.kind, p.candidates.length]).toEqual(['generic', 3]);
    const stateCand = p.candidates.find((x) => x.name === 'Todos')!;
    const r = unwrap(await designer.convertHtmlApp(id, { name: 'Aufgaben', structure: STRUCTURE, include: [stateCand.id, p.candidates[1]!.id] }));
    expect([r.records, r.archived]).toEqual([6, true]);
    const def = await designer.getDefinition(r.appId);
    expect(def.tables.map((t) => t.name)).toEqual(['Übersicht', 'Todos']);
    const ueb = def.tables[0]!;
    const rows = (await designer.query(r.appId, { tableId: ueb.id, limit: 10 })).records;
    const betrag = ueb.fields.find((f) => f.label === 'Betrag')!.id;
    expect(rows.map((x) => x.values[betrag]).sort()).toEqual([123_450n, 2_000n, 350n, 400n].sort());
    expect((await designer.htmlConversionPreview(id, { forms: [], tables: [] })).ok).toBe(true); // Zustand allein reicht
  });
});
